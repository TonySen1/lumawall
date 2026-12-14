//! Windows WASAPI 音频采集、设备枚举与实时 128 频段立体声 FFT 分析。
//!
//! - 支持系统输出设备（Loopback 回环录制）与麦克风等输入设备。
//! - 仅在存在订阅壁纸窗口或设置页电平表开启时打开 WASAPI 采集流，闲置时零开销。
//! - 自动监测默认输出设备变化：通知前端刷新设备列表，并按设置触发壁纸重载。

use crate::desktop;
use crate::store::Settings;
use crate::AppState;
use std::collections::HashSet;
use std::f32::consts::PI;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, AtomicU8, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use windows::core::{Error as WinError, GUID, HRESULT, HSTRING, Interface, PWSTR, Result as WinResult};
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Foundation::{RPC_E_CHANGED_MODE, S_FALSE, S_OK};
use windows::Win32::Media::Audio::{
    eCapture, eConsole, eMultimedia, eRender, EDataFlow, IAudioCaptureClient, IAudioClient,
    IMMDevice, IMMDeviceEnumerator, IMMEndpoint, MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT,
    AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, DEVICE_STATE_ACTIVE, WAVEFORMATEX,
    WAVEFORMATEXTENSIBLE,
};
use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
    COINIT_MULTITHREADED, STGM_READ,
};

const WAVE_FORMAT_TAG_PCM: u16 = 0x0001;
const WAVE_FORMAT_TAG_IEEE_FLOAT: u16 = 0x0003;
const WAVE_FORMAT_TAG_EXTENSIBLE: u16 = 0xFFFE;
const SUBFORMAT_PCM: GUID = GUID::from_u128(0x00000001_0000_0010_8000_00aa00389b71);
const SUBFORMAT_IEEE_FLOAT: GUID = GUID::from_u128(0x00000003_0000_0010_8000_00aa00389b71);

const FFT_SIZE: usize = 512;
const BANDS_PER_CHANNEL: usize = 64;
const TOTAL_BANDS: usize = BANDS_PER_CHANNEL * 2;

#[derive(serde::Serialize, Clone, Debug, PartialEq, Eq)]
pub struct AudioDevice {
    pub id: String,
    pub name: String,
    /// "render" (输出设备回环) | "capture" (输入设备)
    pub flow: String,
    pub is_default: bool,
}

#[derive(serde::Serialize, Clone, Debug)]
pub struct AudioSpectrumPayload {
    pub bands: Vec<f32>,
    pub level: f32,
    pub bass: f32,
    pub mid: f32,
    pub treble: f32,
}

#[derive(serde::Serialize, Clone, Debug)]
pub struct AudioMeterPayload {
    pub level: f32,
    pub gated: bool,
    pub active: bool,
}

pub struct AudioHub {
    recording_volume: AtomicU16,
    recording_threshold: AtomicU8,
    device_id: Mutex<String>,
    device_gen: AtomicU64,
    consumers: Mutex<HashSet<String>>,
    meter_active: AtomicBool,
}

impl AudioHub {
    pub fn new(settings: &Settings) -> Self {
        Self {
            recording_volume: AtomicU16::new(settings.audio_recording_volume.min(200)),
            recording_threshold: AtomicU8::new(settings.audio_recording_threshold.min(100)),
            device_id: Mutex::new(settings.audio_input_device.clone()),
            device_gen: AtomicU64::new(0),
            consumers: Mutex::new(HashSet::new()),
            meter_active: AtomicBool::new(false),
        }
    }

    pub fn apply_settings(&self, settings: &Settings) {
        self.recording_volume
            .store(settings.audio_recording_volume.min(200), Ordering::Relaxed);
        self.recording_threshold
            .store(settings.audio_recording_threshold.min(100), Ordering::Relaxed);
        if let Ok(mut guard) = self.device_id.lock() {
            if *guard != settings.audio_input_device {
                *guard = settings.audio_input_device.clone();
                self.device_gen.fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    pub fn preview_params(&self, recording_volume: u16, recording_threshold: u8) {
        self.recording_volume
            .store(recording_volume.min(200), Ordering::Relaxed);
        self.recording_threshold
            .store(recording_threshold.min(100), Ordering::Relaxed);
    }

    pub fn set_consumer(&self, label: &str, active: bool) {
        if let Ok(mut set) = self.consumers.lock() {
            if active {
                set.insert(label.to_string());
            } else {
                set.remove(label);
            }
        }
    }

    pub fn remove_consumer(&self, label: &str) {
        if let Ok(mut set) = self.consumers.lock() {
            set.remove(label);
        }
    }

    pub fn clear_consumers(&self) {
        if let Ok(mut set) = self.consumers.lock() {
            set.clear();
        }
    }

    pub fn set_meter_active(&self, active: bool) {
        self.meter_active.store(active, Ordering::Relaxed);
    }

    pub fn bump_device_gen(&self) {
        self.device_gen.fetch_add(1, Ordering::Relaxed);
    }

    fn snapshot_state(&self) -> (Vec<String>, bool, u16, u8, String, u64) {
        let consumers = self
            .consumers
            .lock()
            .map(|s| s.iter().cloned().collect())
            .unwrap_or_default();
        let meter = self.meter_active.load(Ordering::Relaxed);
        let vol = self.recording_volume.load(Ordering::Relaxed);
        let thr = self.recording_threshold.load(Ordering::Relaxed);
        let dev = self
            .device_id
            .lock()
            .map(|d| d.clone())
            .unwrap_or_default();
        let gen = self.device_gen.load(Ordering::Relaxed);
        (consumers, meter, vol, thr, dev, gen)
    }
}

struct ComGuard {
    should_uninit: bool,
}

impl ComGuard {
    fn new() -> Self {
        let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let should_uninit = hr == S_OK || hr == S_FALSE || hr != RPC_E_CHANGED_MODE && hr.is_ok();
        Self { should_uninit }
    }
}

impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.should_uninit {
            unsafe { CoUninitialize() };
        }
    }
}

unsafe fn pwstr_to_string_and_free(ptr: PWSTR) -> String {
    if ptr.is_null() {
        return String::new();
    }
    let s = ptr.to_string().unwrap_or_default();
    CoTaskMemFree(Some(ptr.as_ptr() as *const core::ffi::c_void));
    s
}

fn device_id_of(device: &IMMDevice) -> Option<String> {
    unsafe {
        let raw = device.GetId().ok()?;
        let s = pwstr_to_string_and_free(raw);
        if s.is_empty() {
            None
        } else {
            Some(s)
        }
    }
}

fn device_name_of(device: &IMMDevice) -> Option<String> {
    unsafe {
        let store = device.OpenPropertyStore(STGM_READ).ok()?;
        let prop = store.GetValue(&PKEY_Device_FriendlyName).ok()?;
        let raw = PropVariantToStringAlloc(&prop).ok()?;
        let s = pwstr_to_string_and_free(raw);
        let trimmed = s.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    }
}

fn default_endpoint_id(enumerator: &IMMDeviceEnumerator, flow: EDataFlow) -> Option<String> {
    unsafe {
        let dev = enumerator
            .GetDefaultAudioEndpoint(flow, eMultimedia)
            .or_else(|_| enumerator.GetDefaultAudioEndpoint(flow, eConsole))
            .ok()?;
        device_id_of(&dev)
    }
}

/// 枚举当前系统中所有活动的音频输出与输入设备。
pub fn list_audio_devices() -> Vec<AudioDevice> {
    let _com = ComGuard::new();
    let Ok(enumerator): WinResult<IMMDeviceEnumerator> =
        (unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) })
    else {
        return Vec::new();
    };

    let mut result = Vec::new();
    for (flow, flow_name) in [(eRender, "render"), (eCapture, "capture")] {
        let default_id = default_endpoint_id(&enumerator, flow);
        let Ok(collection) = (unsafe { enumerator.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE) })
        else {
            continue;
        };
        let count = unsafe { collection.GetCount() }.unwrap_or(0);
        let mut items = Vec::with_capacity(count as usize);
        for i in 0..count {
            let Ok(dev) = (unsafe { collection.Item(i) }) else {
                continue;
            };
            let Some(id) = device_id_of(&dev) else {
                continue;
            };
            let name = device_name_of(&dev).unwrap_or_else(|| id.clone());
            let is_default = default_id.as_deref() == Some(id.as_str());
            items.push(AudioDevice {
                id,
                name,
                flow: flow_name.to_string(),
                is_default,
            });
        }
        // 默认设备置顶，其余保持枚举顺序
        items.sort_by_key(|d| !d.is_default);
        result.extend(items);
    }
    result
}

/// 获取当前系统默认输出设备 ID（用于监测默认输出设备变更）。
pub fn default_render_device_id() -> Option<String> {
    let _com = ComGuard::new();
    let enumerator: IMMDeviceEnumerator =
        unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.ok()?;
    default_endpoint_id(&enumerator, eRender)
}

#[derive(Clone, Copy, Debug)]
enum SampleKind {
    Float32,
    Pcm16,
    Pcm24,
    Pcm32,
}

#[derive(Clone, Copy, Debug)]
struct AudioFormat {
    channels: usize,
    sample_kind: SampleKind,
    block_align: usize,
}

unsafe fn parse_wave_format(fmt_ptr: *const WAVEFORMATEX) -> Option<AudioFormat> {
    if fmt_ptr.is_null() {
        return None;
    }
    let wfx = std::ptr::read_unaligned(fmt_ptr);
    let channels = wfx.nChannels as usize;
    let block_align = wfx.nBlockAlign as usize;
    if channels == 0 || block_align == 0 {
        return None;
    }
    let sample_kind = match wfx.wFormatTag {
        WAVE_FORMAT_TAG_IEEE_FLOAT if wfx.wBitsPerSample == 32 => SampleKind::Float32,
        WAVE_FORMAT_TAG_PCM => match wfx.wBitsPerSample {
            16 => SampleKind::Pcm16,
            24 => SampleKind::Pcm24,
            32 => SampleKind::Pcm32,
            _ => return None,
        },
        WAVE_FORMAT_TAG_EXTENSIBLE => {
            let ext = std::ptr::read_unaligned(fmt_ptr as *const WAVEFORMATEXTENSIBLE);
            let sub = ext.SubFormat;
            if sub == SUBFORMAT_IEEE_FLOAT && wfx.wBitsPerSample == 32 {
                SampleKind::Float32
            } else if sub == SUBFORMAT_PCM {
                match wfx.wBitsPerSample {
                    16 => SampleKind::Pcm16,
                    24 => SampleKind::Pcm24,
                    32 => SampleKind::Pcm32,
                    _ => return None,
                }
            } else {
                return None;
            }
        }
        _ => return None,
    };
    Some(AudioFormat {
        channels,
        sample_kind,
        block_align,
    })
}

fn read_sample(bytes: &[u8], kind: SampleKind) -> f32 {
    match kind {
        SampleKind::Float32 => {
            if bytes.len() < 4 {
                return 0.0;
            }
            let v = f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
            if v.is_finite() {
                v.clamp(-4.0, 4.0)
            } else {
                0.0
            }
        }
        SampleKind::Pcm16 => {
            if bytes.len() < 2 {
                return 0.0;
            }
            i16::from_le_bytes([bytes[0], bytes[1]]) as f32 / 32768.0
        }
        SampleKind::Pcm24 => {
            if bytes.len() < 3 {
                return 0.0;
            }
            let raw = ((bytes[2] as i32) << 24 | (bytes[1] as i32) << 16 | (bytes[0] as i32) << 8)
                >> 8;
            raw as f32 / 8_388_608.0
        }
        SampleKind::Pcm32 => {
            if bytes.len() < 4 {
                return 0.0;
            }
            i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as f32 / 2_147_483_648.0
        }
    }
}

fn decode_stereo_frames(
    data: &[u8],
    frames: usize,
    fmt: AudioFormat,
    out_left: &mut Vec<f32>,
    out_right: &mut Vec<f32>,
) {
    out_left.clear();
    out_right.clear();
    let sample_bytes = match fmt.sample_kind {
        SampleKind::Pcm16 => 2,
        SampleKind::Pcm24 => 3,
        SampleKind::Float32 | SampleKind::Pcm32 => 4,
    };
    for i in 0..frames {
        let base = i * fmt.block_align;
        if base + sample_bytes > data.len() {
            break;
        }
        let l = read_sample(&data[base..], fmt.sample_kind);
        let r = if fmt.channels >= 2 && base + sample_bytes * 2 <= data.len() {
            read_sample(&data[base + sample_bytes..], fmt.sample_kind)
        } else {
            l
        };
        out_left.push(l);
        out_right.push(r);
    }
}

struct SpectrumAnalyzer {
    ring_l: [f32; FFT_SIZE],
    ring_r: [f32; FFT_SIZE],
    write_pos: usize,
    hann: [f32; FFT_SIZE],
    smoothed_bands: [f32; TOTAL_BANDS],
    smoothed_level: f32,
}

impl SpectrumAnalyzer {
    fn new() -> Self {
        let mut hann = [0.0f32; FFT_SIZE];
        for (i, w) in hann.iter_mut().enumerate() {
            *w = 0.5 * (1.0 - (2.0 * PI * i as f32 / (FFT_SIZE - 1) as f32).cos());
        }
        Self {
            ring_l: [0.0; FFT_SIZE],
            ring_r: [0.0; FFT_SIZE],
            write_pos: 0,
            hann,
            smoothed_bands: [0.0; TOTAL_BANDS],
            smoothed_level: 0.0,
        }
    }

    fn push_samples(&mut self, left: &[f32], right: &[f32]) {
        for (&l, &r) in left.iter().zip(right.iter()) {
            self.ring_l[self.write_pos] = l;
            self.ring_r[self.write_pos] = r;
            self.write_pos = (self.write_pos + 1) % FFT_SIZE;
        }
    }

    fn decay_silence(&mut self) {
        for s in self.ring_l.iter_mut() {
            *s *= 0.6;
        }
        for s in self.ring_r.iter_mut() {
            *s *= 0.6;
        }
    }

    fn compute(&mut self, recording_volume: u16, recording_threshold: u8) -> (Vec<f32>, f32, f32, f32, f32, bool) {
        let gain = (recording_volume.min(200) as f32) / 100.0;

        // 从环形缓冲按时间顺序抽取并施加汉宁窗 + 增益
        let mut re_l = [0.0f32; FFT_SIZE];
        let mut im_l = [0.0f32; FFT_SIZE];
        let mut re_r = [0.0f32; FFT_SIZE];
        let mut im_r = [0.0f32; FFT_SIZE];

        let mut energy_sum = 0.0f32;
        for i in 0..FFT_SIZE {
            let idx = (self.write_pos + i) % FFT_SIZE;
            let sl = self.ring_l[idx] * gain;
            let sr = self.ring_r[idx] * gain;
            energy_sum += 0.5 * (sl * sl + sr * sr);
            let w = self.hann[i];
            re_l[i] = sl * w;
            re_r[i] = sr * w;
        }

        let rms = (energy_sum / FFT_SIZE as f32).sqrt();
        let raw_level = (rms * 3.5).clamp(0.0, 1.0);
        let level_alpha = if raw_level > self.smoothed_level { 0.65 } else { 0.25 };
        self.smoothed_level += (raw_level - self.smoothed_level) * level_alpha;
        let level = self.smoothed_level;

        let thr_norm = (recording_threshold.min(100) as f32) / 100.0;
        let gated = recording_threshold > 0 && level < thr_norm;

        if gated || gain <= 0.0001 {
            for b in self.smoothed_bands.iter_mut() {
                *b *= 0.65;
                if *b < 0.001 {
                    *b = 0.0;
                }
            }
            let (bass, mid, treble) = summarize_bands(&self.smoothed_bands);
            return (self.smoothed_bands.to_vec(), level, bass, mid, treble, gated);
        }

        fft_in_place(&mut re_l, &mut im_l);
        fft_in_place(&mut re_r, &mut im_r);

        let floor = thr_norm * 0.25;
        for band in 0..BANDS_PER_CHANNEL {
            let l_val = band_magnitude(&re_l, &im_l, band, BANDS_PER_CHANNEL, floor);
            let r_val = band_magnitude(&re_r, &im_r, band, BANDS_PER_CHANNEL, floor);

            let prev_l = self.smoothed_bands[band];
            let alpha_l = if l_val > prev_l { 0.68 } else { 0.28 };
            self.smoothed_bands[band] = prev_l + (l_val - prev_l) * alpha_l;

            let idx_r = BANDS_PER_CHANNEL + band;
            let prev_r = self.smoothed_bands[idx_r];
            let alpha_r = if r_val > prev_r { 0.68 } else { 0.28 };
            self.smoothed_bands[idx_r] = prev_r + (r_val - prev_r) * alpha_r;
        }

        let (bass, mid, treble) = summarize_bands(&self.smoothed_bands);
        (self.smoothed_bands.to_vec(), level, bass, mid, treble, false)
    }
}

fn summarize_bands(bands: &[f32; TOTAL_BANDS]) -> (f32, f32, f32) {
    let avg_range = |start: usize, end: usize| -> f32 {
        let mut sum = 0.0f32;
        let count = (end - start).max(1);
        for i in start..end {
            sum += 0.5 * (bands[i] + bands[BANDS_PER_CHANNEL + i]);
        }
        (sum / count as f32).clamp(0.0, 1.0)
    };
    (avg_range(0, 12), avg_range(12, 36), avg_range(36, 64))
}

fn band_magnitude(re: &[f32; FFT_SIZE], im: &[f32; FFT_SIZE], band: usize, total: usize, floor: f32) -> f32 {
    let half = FFT_SIZE / 2;
    let f0 = (half as f32).powf(band as f32 / total as f32);
    let f1 = (half as f32).powf((band + 1) as f32 / total as f32);
    let b0 = (f0.floor() as usize).clamp(1, half - 1);
    let b1 = (f1.ceil() as usize).clamp(b0 + 1, half);

    let mut peak = 0.0f32;
    for k in b0..b1 {
        let mag = (re[k] * re[k] + im[k] * im[k]).sqrt() / (FFT_SIZE as f32 * 0.25);
        if mag > peak {
            peak = mag;
        }
    }
    // 压缩动态范围并扣除阈值底噪，兼容 Wallpaper Engine 0..1 频谱习惯
    let scaled = (peak * 2.2).powf(0.75);
    ((scaled - floor).max(0.0)).clamp(0.0, 1.0)
}

fn fft_in_place(re: &mut [f32; FFT_SIZE], im: &mut [f32; FFT_SIZE]) {
    let n = FFT_SIZE;
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }

    let mut len = 2usize;
    while len <= n {
        let half = len >> 1;
        let angle = -2.0 * PI / (len as f32);
        let wlen_re = angle.cos();
        let wlen_im = angle.sin();
        let mut i = 0usize;
        while i < n {
            let mut w_re = 1.0f32;
            let mut w_im = 0.0f32;
            for k in 0..half {
                let u_re = re[i + k];
                let u_im = im[i + k];
                let idx = i + k + half;
                let t_re = re[idx] * w_re - im[idx] * w_im;
                let t_im = re[idx] * w_im + im[idx] * w_re;
                re[idx] = u_re - t_re;
                im[idx] = u_im - t_im;
                re[i + k] = u_re + t_re;
                im[i + k] = u_im + t_im;
                let next_w_re = w_re * wlen_re - w_im * wlen_im;
                w_im = w_re * wlen_im + w_im * wlen_re;
                w_re = next_w_re;
            }
            i += len;
        }
        len <<= 1;
    }
}

struct ActiveCapture {
    client: IAudioClient,
    capture: IAudioCaptureClient,
    format: AudioFormat,
    device_id: String,
    device_gen: u64,
}

impl Drop for ActiveCapture {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
        }
    }
}

fn open_capture(device_id: &str, device_gen: u64) -> Option<ActiveCapture> {
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
        let device: IMMDevice = if !device_id.trim().is_empty() {
            let wide_id = HSTRING::from(device_id);
            enumerator
                .GetDevice(&wide_id)
                .or_else(|_| {
                    enumerator
                        .GetDefaultAudioEndpoint(eRender, eMultimedia)
                        .or_else(|_| enumerator.GetDefaultAudioEndpoint(eRender, eConsole))
                })
                .ok()?
        } else {
            enumerator
                .GetDefaultAudioEndpoint(eRender, eMultimedia)
                .or_else(|_| enumerator.GetDefaultAudioEndpoint(eRender, eConsole))
                .ok()?
        };

        let endpoint: IMMEndpoint = device.cast().ok()?;
        let flow = endpoint.GetDataFlow().ok()?;
        let stream_flags = if flow == eRender {
            AUDCLNT_STREAMFLAGS_LOOPBACK
        } else {
            0
        };

        let client: IAudioClient = device.Activate(CLSCTX_ALL, None).ok()?;
        let fmt_ptr = client.GetMixFormat().ok()?;
        let parsed = parse_wave_format(fmt_ptr);
        let init_res = if parsed.is_some() {
            client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                stream_flags,
                1_000_000, // 100ms 缓冲
                0,
                fmt_ptr,
                None,
            )
        } else {
            Err(WinError::from_hresult(HRESULT(-1)))
        };
        CoTaskMemFree(Some(fmt_ptr as *const core::ffi::c_void));
        let format = parsed?;
        init_res.ok()?;

        let capture: IAudioCaptureClient = client.GetService().ok()?;
        client.Start().ok()?;

        Some(ActiveCapture {
            client,
            capture,
            format,
            device_id: device_id.to_string(),
            device_gen,
        })
    }
}

fn drain_capture(
    cap: &ActiveCapture,
    analyzer: &mut SpectrumAnalyzer,
    left_buf: &mut Vec<f32>,
    right_buf: &mut Vec<f32>,
) -> Result<bool, ()> {
    let mut got_audio = false;
    unsafe {
        loop {
            let packet_frames = cap.capture.GetNextPacketSize().map_err(|_| ())?;
            if packet_frames == 0 {
                break;
            }
            let mut data_ptr: *mut u8 = std::ptr::null_mut();
            let mut num_frames: u32 = 0;
            let mut flags: u32 = 0;
            cap.capture
                .GetBuffer(&mut data_ptr, &mut num_frames, &mut flags, None, None)
                .map_err(|_| ())?;
            let n = num_frames as usize;
            if n > 0 {
                got_audio = true;
                if (flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)) != 0 || data_ptr.is_null() {
                    left_buf.clear();
                    right_buf.clear();
                    left_buf.resize(n, 0.0);
                    right_buf.resize(n, 0.0);
                    analyzer.push_samples(left_buf, right_buf);
                } else {
                    let byte_len = n * cap.format.block_align;
                    let slice = std::slice::from_raw_parts(data_ptr, byte_len);
                    decode_stereo_frames(slice, n, cap.format, left_buf, right_buf);
                    analyzer.push_samples(left_buf, right_buf);
                }
            }
            cap.capture.ReleaseBuffer(num_frames).map_err(|_| ())?;
        }
    }
    Ok(got_audio)
}

/// 启动后台 WASAPI 音频采集与默认输出设备热插拔监测线程。
pub fn spawn_audio_loop(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("lumawall-audio".into())
        .spawn(move || {
            let _com = ComGuard::new();
            let mut analyzer = SpectrumAnalyzer::new();
            let mut active_cap: Option<ActiveCapture> = None;
            let mut left_buf = Vec::with_capacity(2048);
            let mut right_buf = Vec::with_capacity(2048);
            let mut last_default_render = default_render_device_id();
            let mut last_device_poll = Instant::now();
            let mut last_meter_emit = Instant::now();
            let mut sent_zero_spectrum = true;

            loop {
                let Some(hub) = app.try_state::<AudioHub>() else {
                    std::thread::sleep(Duration::from_millis(150));
                    continue;
                };

                // 每 ~1s 轮询系统默认输出设备是否变化
                if last_device_poll.elapsed() >= Duration::from_secs(1) {
                    last_device_poll = Instant::now();
                    let current_default = default_render_device_id();
                    if current_default != last_default_render {
                        let had_previous = last_default_render.is_some();
                        last_default_render = current_default;
                        if had_previous {
                            let _ = app.emit_to("main", "lw:audio-devices-changed", ());
                            hub.bump_device_gen();
                            if let Some(state) = app.try_state::<AppState>() {
                                let reload = state
                                    .0
                                    .store
                                    .lock()
                                    .map(|d| d.settings.audio_reload_on_device_change)
                                    .unwrap_or(true);
                                if reload {
                                    state.0.audio_reload_seq.fetch_add(1, Ordering::Relaxed);
                                    desktop::request_sync(&app);
                                }
                            }
                        }
                    }
                }

                let (consumers, meter_active, rec_vol, rec_thr, dev_id, dev_gen) =
                    hub.snapshot_state();
                let need_capture = !consumers.is_empty() || meter_active;

                if !need_capture {
                    if active_cap.is_some() {
                        active_cap = None;
                    }
                    std::thread::sleep(Duration::from_millis(150));
                    continue;
                }

                // 检查设备变更或重新打开采集流
                let need_reopen = match &active_cap {
                    None => true,
                    Some(cap) => cap.device_id != dev_id || cap.device_gen != dev_gen,
                };
                if need_reopen {
                    drop(active_cap.take());
                    active_cap = open_capture(&dev_id, dev_gen);
                    if active_cap.is_none() {
                        if meter_active && last_meter_emit.elapsed() >= Duration::from_millis(120) {
                            last_meter_emit = Instant::now();
                            let _ = app.emit_to(
                                "main",
                                "lw:audio-meter",
                                AudioMeterPayload {
                                    level: 0.0,
                                    gated: false,
                                    active: false,
                                },
                            );
                        }
                        std::thread::sleep(Duration::from_millis(250));
                        continue;
                    }
                }

                let mut stream_ok = true;
                let mut got_audio = false;
                if let Some(cap) = &active_cap {
                    match drain_capture(cap, &mut analyzer, &mut left_buf, &mut right_buf) {
                        Ok(got) => got_audio = got,
                        Err(()) => stream_ok = false,
                    }
                }

                if !stream_ok {
                    active_cap = None;
                    std::thread::sleep(Duration::from_millis(250));
                    continue;
                }

                if !got_audio {
                    analyzer.decay_silence();
                }

                let (bands, level, bass, mid, treble, gated) = analyzer.compute(rec_vol, rec_thr);

                if !consumers.is_empty() {
                    let is_zero = level < 0.001 && bands.iter().all(|&b| b < 0.001);
                    if !is_zero || !sent_zero_spectrum {
                        let payload = AudioSpectrumPayload {
                            bands,
                            level,
                            bass,
                            mid,
                            treble,
                        };
                        for label in &consumers {
                            let _ = app.emit_to(label, "lw:audio-spectrum", payload.clone());
                        }
                        sent_zero_spectrum = is_zero;
                    }
                }

                if meter_active && last_meter_emit.elapsed() >= Duration::from_millis(45) {
                    last_meter_emit = Instant::now();
                    let _ = app.emit_to(
                        "main",
                        "lw:audio-meter",
                        AudioMeterPayload {
                            level,
                            gated,
                            active: true,
                        },
                    );
                }

                std::thread::sleep(Duration::from_millis(33));
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fft_detects_sine_wave_and_silence() {
        let mut analyzer = SpectrumAnalyzer::new();
        let mut left = vec![0.0f32; FFT_SIZE];
        let mut right = vec![0.0f32; FFT_SIZE];
        // 440Hz-ish bin (k = 16 at 512 samples)
        for i in 0..FFT_SIZE {
            let v = (2.0 * PI * 16.0 * i as f32 / FFT_SIZE as f32).sin() * 0.5;
            left[i] = v;
            right[i] = v;
        }
        analyzer.push_samples(&left, &right);
        let (bands, level, _bass, _mid, _treble, gated) = analyzer.compute(100, 0);
        assert_eq!(bands.len(), TOTAL_BANDS);
        assert!(!gated);
        assert!(level > 0.2, "expected positive level, got {level}");
        assert!(bands.iter().any(|&b| b > 0.1), "expected active FFT bands");

        // 静音衰减到 0
        let zeros = vec![0.0f32; FFT_SIZE];
        for _ in 0..30 {
            analyzer.push_samples(&zeros, &zeros);
            analyzer.compute(100, 0);
        }
        let (bands_after, level_after, _, _, _, _) = analyzer.compute(100, 0);
        assert!(level_after < 0.01);
        assert!(bands_after.iter().all(|&b| b < 0.01));
    }

    #[test]
    fn recording_volume_scales_level_and_threshold_gates() {
        let mut quiet = vec![0.02f32; FFT_SIZE];
        for (i, v) in quiet.iter_mut().enumerate() {
            *v *= (2.0 * PI * 8.0 * i as f32 / FFT_SIZE as f32).sin();
        }

        let mut a0 = SpectrumAnalyzer::new();
        a0.push_samples(&quiet, &quiet);
        let (b0, l0, _, _, _, _) = a0.compute(0, 0);
        assert_eq!(l0, 0.0);
        assert!(b0.iter().all(|&x| x == 0.0));

        let mut a100 = SpectrumAnalyzer::new();
        a100.push_samples(&quiet, &quiet);
        let (_, l100, _, _, _, g100) = a100.compute(100, 0);
        assert!(!g100);
        assert!(l100 > 0.0);

        let mut a200 = SpectrumAnalyzer::new();
        a200.push_samples(&quiet, &quiet);
        let (_, l200, _, _, _, _) = a200.compute(200, 0);
        assert!(l200 > l100, "200% volume should exceed 100%");

        // 高阈值应拦截安静信号，但放行响亮信号
        let mut gated_analyzer = SpectrumAnalyzer::new();
        gated_analyzer.push_samples(&quiet, &quiet);
        let (bg, _, _, _, _, is_gated) = gated_analyzer.compute(100, 80);
        assert!(is_gated);
        assert!(bg.iter().all(|&x| x == 0.0));

        let loud: Vec<f32> = (0..FFT_SIZE)
            .map(|i| 0.9 * (2.0 * PI * 8.0 * i as f32 / FFT_SIZE as f32).sin())
            .collect();
        let mut loud_analyzer = SpectrumAnalyzer::new();
        loud_analyzer.push_samples(&loud, &loud);
        loud_analyzer.compute(100, 80);
        let (bl, ll, _, _, _, loud_gated) = loud_analyzer.compute(100, 80);
        assert!(!loud_gated);
        assert!(ll >= 0.8);
        assert!(bl.iter().any(|&x| x > 0.05));
    }

    #[test]
    fn decodes_pcm16_and_float32_frames() {
        let mut l = Vec::new();
        let mut r = Vec::new();

        // PCM 16-bit mono
        let pcm_mono: [u8; 4] = [0x00, 0x40, 0x00, 0xC0]; // +0.5, -0.5
        decode_stereo_frames(
            &pcm_mono,
            2,
            AudioFormat {
                channels: 1,
                sample_kind: SampleKind::Pcm16,
                block_align: 2,
            },
            &mut l,
            &mut r,
        );
        assert_eq!(l.len(), 2);
        assert!((l[0] - 0.5).abs() < 0.001);
        assert!((r[0] - 0.5).abs() < 0.001);
        assert!((l[1] + 0.5).abs() < 0.001);

        // Float32 stereo
        let mut f32_stereo = Vec::new();
        f32_stereo.extend_from_slice(&0.25f32.to_le_bytes());
        f32_stereo.extend_from_slice(&(-0.75f32).to_le_bytes());
        decode_stereo_frames(
            &f32_stereo,
            1,
            AudioFormat {
                channels: 2,
                sample_kind: SampleKind::Float32,
                block_align: 8,
            },
            &mut l,
            &mut r,
        );
        assert_eq!(l.len(), 1);
        assert!((l[0] - 0.25).abs() < 1e-6);
        assert!((r[0] + 0.75).abs() < 1e-6);
    }
}
