use std::collections::BTreeMap;
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct Timer(BTreeMap<String, Instant>);

impl Timer {
    // Drop only cached bytes after 30s. Keep the paused decoder and avoid
    // evicting a video that is still visible on a second monitor.
    pub fn trim_video_cache(&self, inner: &crate::app::Inner, now: Instant) {
        if self.0.is_empty() {
            return;
        }
        let Ok(data) = inner.store.lock() else { return };
        let Ok(mut cache) = inner.video_cache.lock() else {
            return;
        };
        cache.retain(|id, _| self.keep_video(&data.assignments, id, now));
    }

    fn keep_video(&self, assignments: &BTreeMap<String, String>, id: &str, now: Instant) -> bool {
        assignments.iter().any(|(monitor, video)| {
            video == id
                && !self
                    .0
                    .get(monitor)
                    .is_some_and(|since| now.duration_since(*since) >= Duration::from_secs(30))
        })
    }

    pub fn update(&mut self, enabled: bool, covered: &[String], now: Instant) -> Vec<String> {
        if !enabled {
            self.0.clear();
            return Vec::new();
        }
        self.0.retain(|key, _| covered.contains(key));
        for key in covered {
            if !self.0.contains_key(key) {
                self.0.insert(key.clone(), now);
            }
        }
        self.0
            .iter()
            .filter(|(_, since)| now.duration_since(**since) >= Duration::from_secs(180))
            .map(|(key, _)| key.clone())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_continuously_covered_displays_expire() {
        let mut timer = Timer::default();
        let start = Instant::now();
        let mut step = |t, keys: &[&str]| {
            timer.update(
                true,
                &keys.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
                start + Duration::from_secs(t),
            )
        };
        assert!(step(0, &["a"]).is_empty());
        assert!(step(179, &["b", "a"]).is_empty());
        assert_eq!(step(180, &["a", "b"]), ["a"]);
        assert!(step(181, &["b"]).is_empty());
        assert_eq!(step(359, &["b", "a"]), ["b"]);
        assert!(step(360, &[]).is_empty());
    }

    #[test]
    fn shared_video_is_cached_until_both_displays_have_paused_for_30_seconds() {
        let mut timer = Timer::default();
        let start = Instant::now();
        let assignments = BTreeMap::from([("a".into(), "v".into()), ("b".into(), "v".into())]);
        timer.update(true, &["a".into()], start);
        assert!(timer.keep_video(&assignments, "v", start + Duration::from_secs(40)));
        timer.update(
            true,
            &["a".into(), "b".into()],
            start + Duration::from_secs(40),
        );
        assert!(timer.keep_video(&assignments, "v", start + Duration::from_secs(69)));
        assert!(!timer.keep_video(&assignments, "v", start + Duration::from_secs(70)));
    }

    #[test]
    fn changing_policy_resets_elapsed_time() {
        let mut timer = Timer::default();
        let start = Instant::now();
        let keys = ["a".to_string()];
        timer.update(true, &keys, start);
        assert!(timer
            .update(false, &keys, start + Duration::from_secs(200))
            .is_empty());
        assert!(timer
            .update(true, &keys, start + Duration::from_secs(201))
            .is_empty());
    }
}
