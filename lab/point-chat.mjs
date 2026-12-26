// Portless. No capture devices, controller, credentials or model.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright";

const bundle = await build({
  define: { "import.meta.glob": "fixtureGlob" },
  banner: { js: "const fixtureGlob=()=>({});" },
  plugins: [
    {
      name: "synthetic-dictation",
      setup(builder) {
        builder.onLoad({ filter: /\/ui\/voice\.ts$/ }, async ({ path }) => ({
          loader: "ts",
          contents:
            (await readFile(path, "utf8")).replace(
              "export async function listen(",
              "async function unusedListen(",
            ) +
            'export async function listen(bot, callbacks){ callbacks.text("Which button?"); return {mode(){},finish(){},close(){window.stopped=true}} }',
        }));
      },
    },
  ],
  bundle: true,
  write: false,
  jsx: "automatic",
  loader: { ".css": "empty" },
  stdin: {
    resolveDir: process.cwd(),
    loader: "tsx",
    contents: `
    import {createRoot} from "react-dom/client";
    import {useState} from "react";
    import {PointChat} from "./ui/point-chat.tsx";
    import {Dialog} from "./ui/dialog.tsx";
    const canvas=document.createElement("canvas");
    canvas.width=1000; canvas.height=500;
    const ctx=canvas.getContext("2d");ctx.fillStyle="#eee";ctx.fillRect(0,0,1000,500);
    window.requests=[];
    window.fetch=async (url,{body})=>{
      const op=url.split("?")[0];
      window.requests.push(op);
      if(op==="/computer"){
        const d=JSON.parse(body);
        if(d.op!=="preview")throw Error("Unexpected computer operation");
        return Response.json({mode:"view",generation:"fixture",value:canvas.toDataURL("image/jpeg").split(",")[1]});
      }
      if(op==="/upload"){window.preview=await createImageBitmap(body);return Response.json({id:"picture"})}
      throw Error("Unexpected request");
    };
    function Fixture(){
      const [edit,set]=useState(false);
      if(edit) return null;
      return <Dialog label="Review" large close={()=>set(true)}>
        <h2>Review</h2>
        <PointChat bot="fixture" name="Sol" computer previews={!window.noPreview} local={false} listens={true}
          ask={async (id,text,files)=>{window.sent={text,files};return true}}
          add={(file,text)=>{window.draft=[file.name,text]}} close={()=>set(true)}/>
      </Dialog>
    }
    createRoot(document.body.appendChild(document.createElement("div"))).render(<Fixture/>);
  `,
  },
});
const browser = await chromium.launch({ headless: true });
try {
  for (const [theme, width] of [
    ["dark", 1100],
    ["light", 390],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 820 } });
    page.setDefaultTimeout(3500);
    page.on("pageerror", (e) => console.error(e.message));
    await page.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html",
        body:
          '<html data-appearance="' +
          theme +
          '"><body data-live></body></html>',
      }),
    );
    await page.goto("https://fixture.invalid");
    for (const file of ["style", "window", "desktop", "point-chat"])
      await page.addStyleTag({
        content: await readFile("ui/" + file + ".css", "utf8"),
      });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const button = (name) => page.getByRole("button", { name, exact: true });
    // The bot's computer is on, so its screen is there without a press.
    const stage = page.locator(".point-stage");
    await stage.press("ArrowRight");
    await button("Add to message").click();
    assert.match(await page.evaluate(() => window.draft[1]), /ring/);
    const drag = async (a, b) => {
      await stage.scrollIntoViewIfNeeded();
      const { x, y, width, height } = await stage.boundingBox();
      const move = (f) => page.mouse.move(x + width * f, y + height * f);
      await move(a);
      await page.mouse.down();
      await move(b);
      await page.mouse.up();
    };
    // The question can lie over a mark that covers most of a picture.
    await page.keyboard.press("Escape");
    await drag(0.75, 0.25);
    await button("Hide something private").click();
    await drag(0.4, 0.6);
    await page.locator(".point-cover").waitFor();
    assert.deepEqual(await page.evaluate(() => window.requests), ["/computer"]);
    assert.ok(
      await page
        .locator("[role=dialog]")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    const question = page.getByLabel("Question for Sol");
    if (theme === "light") {
      await button("Ask by voice").click();
      await page.waitForFunction(
        () => document.querySelector("textarea").value === "Which button?",
      );
      assert.ok(await button("Ask Sol").isDisabled());
      await button("Stop voice typing").click();
      await page.waitForFunction(() => window.stopped);
      // Right after stopping, a press doesn't send yet.
      await button("Ask Sol").click();
      await page.waitForTimeout(550);
      assert.equal(await page.evaluate(() => window.sent), undefined);
    } else await question.fill("Which button?");
    assert.deepEqual(await page.evaluate(() => window.requests), ["/computer"]);
    await button("Ask Sol").click();
    await page.waitForFunction(() => window.sent);
    assert.deepEqual(await page.evaluate(() => window.sent), {
      text: "Which button?",
      files: ["picture"],
    });
    const [w, h, pixel] = await page.evaluate(() => {
      const image = window.preview,
        c = document.createElement("canvas").getContext("2d");
      c.drawImage(image, -image.width / 2, -image.height / 2);
      return [image.width, image.height, c.getImageData(0, 0, 1, 1).data[0]];
    });
    assert.ok(
      Math.abs(w - 500) < 12 && Math.abs(h - 250) < 12 && pixel === 17,
      JSON.stringify([w, h, pixel]),
    );
    assert.deepEqual(await page.evaluate(() => window.requests), ["/computer", "/upload"]);
    await page.reload();
    await page.evaluate(() => (window.noPreview = true));
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByText("Sol’s computer", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.requests), []);
    await page.close();
    console.log(theme, "passed");
  }
} finally {
  await browser.close();
}
