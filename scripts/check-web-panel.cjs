const { chromium } = require("playwright");
const assert = require("node:assert/strict");

(async () => {
  const browser = await chromium.launch({ channel: "msedge", args: ["--enable-unsafe-swiftshader"] });
  try {
    const context = await browser.newContext({ viewport: { width: 720, height: 540 } });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", e => console.error(e.message));
    const open = async (id = "builtin-blackhole") => {
      await page.goto(process.env.LW_TEST_BASE + "/w/" + id + "/index.html");
      await page.waitForSelector(".bh-style.is-on", { state: "attached" });
    };
    const style = () => page.locator(".bh-style.is-on").getAttribute("title");
    await open();
    if (process.argv[2] === "write") {
      assert.equal(await style(), "Pantagruel");
      const second = await page.context().newPage();
      await second.goto(page.url());
      const host = await context.newPage();
      const parent = require("node:http").createServer((_, response) => {
        response.setHeader("Content-Type", "text/html");
        response.end('<iframe sandbox="allow-scripts allow-same-origin allow-forms allow-popups" src="' + page.url() + '"></iframe>');
      });
      await new Promise(resolve => parent.listen(0, "127.0.0.1", resolve));
      try {
        await host.goto("http://127.0.0.1:" + parent.address().port);
      } finally {
        parent.close();
      }
      const frame = host.frames()[1];
      await frame.waitForSelector(".bh-style.is-on", { state: "attached", timeout: 5000 });
      await frame.evaluate(() => localStorage.setItem("embedded", "ok"));
      await host.close();
      await second.waitForSelector(".bh-style.is-on", { state: "attached" });
      await page.evaluate(() => {
        localStorage.setItem("temporary", "delete me");
        localStorage.removeItem("temporary");
        localStorage.example = "</script>中文";
      });
      await page.locator(".bh-style[title=Grandgousier]").evaluate(el => el.click());
      await page.locator("input[type=range]").first().evaluate(el => {
        el.value = "47";
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.waitForFunction(() => JSON.parse(localStorage.getItem("bhwall.settings.v1"))?.bhIncl === 47);
      assert.equal(await style(), "Grandgousier");
      await second.waitForFunction(() => window.blackHoleWallpaper.settings.bhIncl === 47, null, { timeout: 3000 });
      assert.equal(await second.locator(".bh-style.is-on").getAttribute("title"), "Grandgousier");
    } else {
      assert.equal(await page.evaluate(() => localStorage.getItem("embedded")), "ok");
      assert.deepEqual(await page.evaluate(() => [localStorage.example, localStorage.getItem("temporary")]), ["</script>中文", null]);
      assert.equal(await style(), "Grandgousier");
      assert.equal(await page.locator("input[type=range]").first().inputValue(), "47");
      await page.evaluate(() => window.postMessage({ type: "lw:we-props", props: { bhstyle: { value: "gargantua" } } }, "*"));
      await page.waitForFunction(() => window.blackHoleWallpaper.settings.bhStyle === "gargantua");
      await open("web-second");
      assert.equal(await page.evaluate(() => localStorage.getItem("example")), null);
      await page.evaluate(() => { localStorage.setItem("test", "1"); localStorage.clear(); });
      await page.reload();
      assert.equal(await page.evaluate(() => localStorage.getItem("test")), null);
      assert.equal(await style(), "Pantagruel");
    }
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
