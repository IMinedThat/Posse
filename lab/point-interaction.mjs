// Portless and hidden. Drawn screens only: no capture, microphone, controller,
// credentials or model. SHOTS=<folder> keeps pictures of the drawn screens.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright";

const shots = process.env.SHOTS;
const { outputFiles } = await build({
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
            `export async function listen(bot, on){
              window.listening=(window.listening??0)+1; window.say=on.text;
              window.level=on.level;
              return {mode(){},finish(){on.writing();
                const end=()=>on.text("in red?"); window.late?window.landed=end:setTimeout(end,60)},
                close(){window.listening--}} }`,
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
    import {useEffect,useState} from "react";
    import {PointChat} from "./ui/point-chat.tsx";
    import {Dialog} from "./ui/dialog.tsx";
    const o=window.options;
    const canvas=document.createElement("canvas");
    canvas.width=1024; canvas.height=680;
    const c=canvas.getContext("2d");
    c.fillStyle="#dfe6ee";c.fillRect(0,0,1024,680);
    c.fillStyle="#fff";c.fillRect(90,60,840,560);
    c.fillStyle="#222";c.font="28px sans-serif";c.fillText("Synthetic invoice",130,120);
    c.font="18px sans-serif";
    ["Paper","Ink","Shipping"].forEach((t,i)=>{c.fillText(t,130,190+i*44);c.fillText("€ "+(i+1)*12+".00",780,190+i*44)});
    c.fillStyle="#c62828";c.fillRect(740,520,150,50);c.fillStyle="#fff";c.fillText("Pay now",780,551);
    window.requests=[];window.sent=[];window.uploads=[];window.closes=0;window.stopped=0;
    window.fetch=async (url,{body})=>{
      const path=url.split("?")[0];
      const d=typeof body==="string"?JSON.parse(body):undefined;
      window.requests.push(path+(d?":"+d.op:""));
      if(path==="/computer"){
        if(d.op==="preview"&&!o.on)return Response.json({value:null,mode:"off"});
        return Response.json({value:canvas.toDataURL("image/jpeg").split(",")[1]});
      }
      if(path==="/upload"){
        if(o.slow)await new Promise(r=>window.release=r);
        const image=await createImageBitmap(body);
        const pen=document.createElement("canvas").getContext("2d");
        pen.drawImage(image,-image.width/2,-image.height/2);
        window.uploads.push([image.width,image.height,pen.getImageData(0,0,1,1).data[0]]);
        return Response.json({id:"p"+window.uploads.length});
      }
      return Response.json({ok:true});
    };
    Object.defineProperty(navigator,"mediaDevices",{value:{getDisplayMedia:o.share&&(async want=>{
      window.wanted=want;
      if(window.deny)throw new DOMException("no","NotAllowedError");
      const stream=canvas.captureStream(10);
      window.drawing=setInterval(()=>c.fillRect(0,0,1,1),50);
      for(const t of stream.getTracks()){const stop=t.stop.bind(t);t.stop=()=>{window.stopped++;stop()}}
      return stream;
    })}});
    function Fixture(){
      const [open,set]=useState(true),[turns,tell]=useState([]);
      window.reply=(change)=>tell(old=>[...old.slice(0,-1),{...old.at(-1),...change}]);
      window.open_=()=>set(true);
      const close=()=>{window.closes++;set(false)};
      useEffect(()=>{
        const esc=e=>{if(e.key==="Escape"&&!e.defaultPrevented)close()};
        window.addEventListener("keydown",esc);return()=>window.removeEventListener("keydown",esc);
      });
      return <>
        <div id="chat" style={{height:200,overflow:"auto"}}><div style={{height:900}}>Chat</div></div>
        <textarea aria-label="Draft" defaultValue="Half a thought"/>
        {open&&<Dialog label="Point and chat" large close={close}>
        <h2>Point and chat</h2>
        <PointChat bot="fixture" name="Sol" computer={!o.none} previews={o.previews} local={!!o.local} listens
          stop={o.turns?()=>window.stops=(window.stops??0)+1:undefined}
          blocked={o.blocked} billed={!!o.billed} turns={o.turns?turns:undefined}
          ask={async (id,text,files)=>{
            window.sent.push({id,text,files});
            if(window.lose){window.lose=false;return false}
            if(o.turns)tell(old=>[...old,{id,text:"",status:"working",detail:""}]);
            return true;
          }}
          add={(file,text)=>{window.draft=[file.name,text];set(false)}} close={close}/>
      </Dialog>}</>
    }
    createRoot(document.body.appendChild(document.createElement("div"))).render(<Fixture/>);
  `,
  },
});
const styles = await Promise.all(
  ["style", "window", "desktop", "point-chat"].map((file) =>
    readFile("ui/" + file + ".css", "utf8"),
  ),
);
const browser = await chromium.launch({ headless: true });
async function open(options = {}, { theme = "dark", width = 1200 } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 820 } });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => {
    throw e;
  });
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<html data-appearance="${theme}"><body data-live></body></html>`,
    }),
  );
  await page.goto("https://fixture.invalid");
  for (const content of styles) await page.addStyleTag({ content });
  await page.evaluate((o) => (window.options = o), { on: true, ...options });
  await page.addScriptTag({ content: outputFiles[0].text });
  const get = (name) => page.evaluate((n) => window[n], name);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const stage = page.locator(".point-stage");
  const at = async (x, y) => {
    const box = await stage.boundingBox();
    return [box.x + box.width * x, box.y + box.height * y];
  };
  return {
    page,
    get,
    button,
    stage,
    at,
    question: page.getByLabel("Question for Sol"),
    click: async (x, y) => page.mouse.click(...(await at(x, y))),
    drag: async (a, b) => {
      await page.mouse.move(...(await at(...a)));
      await page.mouse.down();
      await page.mouse.move(...(await at(...b)), { steps: 3 });
      await page.mouse.up();
    },
    still: async () => {
      await page.waitForFunction(() =>
        document.querySelector(".point-ask:not([data-placed=false])"),
      );
      // The dialog moves a little while it opens, and the picture with it.
      await page.evaluate(() =>
        Promise.all(
          [...document.querySelectorAll(".shade, [role=dialog]")]
            .flatMap((e) => e.getAnimations())
            .map((a) => a.finished),
        ),
      );
    },
    ready: () =>
      page.waitForFunction(
        () => !document.querySelector(".point-send").disabled,
      ),
    shot: (name) =>
      shots && page.screenshot({ path: `${shots}/${name}-${theme}.png` }),
  };
}
const checks = {
  // Opens on the bot's screen, and nothing leaves before Return.
  async "point, type, answer, ask more"() {
    const w = await open({ turns: true });
    await w.still();
    await w.page.waitForFunction(() =>
      document.activeElement.matches(".point-stage"),
    );
    assert.deepEqual(await w.get("requests"), ["/computer:preview"]);
    await w.shot("open");
    await w.page.keyboard.press("Enter");
    assert.equal((await w.get("sent")).length, 0);
    await w.click(0.8, 0.8);
    await w.page.waitForFunction(() =>
      document.activeElement.matches("textarea"),
    );
    await w.page.keyboard.type("What does");
    await w.page.keyboard.press("Shift+Enter");
    await w.page.keyboard.type("this do?");
    await w.ready();
    // What is bright on screen is what is uploaded.
    const [bright, still] = await w.page.evaluate(() =>
      [".point-bright", ".point-stage"].map((q) => {
        const { width, height } = document
          .querySelector(q)
          .getBoundingClientRect();
        return [width, height];
      }),
    );
    await w.page.waitForTimeout(250);
    await w.shot("asking");
    assert.deepEqual(await w.get("requests"), ["/computer:preview"]);
    await w.page.keyboard.press("Enter");
    await w.page.keyboard.press("Enter");
    await w.page.getByText("Sol is looking…").waitFor();
    let sent = await w.get("sent");
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /^What does\nthis do\?\n\nThe ring/);
    assert.deepEqual(sent[0].files, ["p1"]);
    const [[width, height]] = await w.get("uploads");
    assert.ok(Math.abs((bright[0] / still[0]) * 1024 - width) < 2);
    assert.ok(Math.abs((bright[1] / still[1]) * 680 - height) < 2);
    // Nothing more goes out while it answers.
    await w.question.fill("And if I press it?");
    await w.question.press("Enter");
    assert.equal((await w.get("sent")).length, 1);
    await w.button("Stop").click();
    assert.equal(await w.get("stops"), 1);
    await w.page.evaluate(() =>
      window.reply({ text: "It **pays** the invoice.", status: "done" }),
    );
    await w.page.getByText("Sol answered.").waitFor({ state: "attached" });
    await w.page.locator(".point-answer strong").waitFor();
    await w.page.waitForTimeout(250);
    await w.shot("answered");
    // The same place again is only words.
    await w.question.press("Enter");
    await w.page.waitForFunction(() => window.sent.length === 2);
    sent = await w.get("sent");
    assert.deepEqual([sent[1].text, sent[1].files], ["And if I press it?", []]);
    assert.notEqual(sent[0].id, sent[1].id);
    await w.page.evaluate(() =>
      window.reply({ text: "Look at this.", status: "review" }),
    );
    await w.page.getByText("Sol needs you in the chat.").waitFor();
    await w.page.evaluate(() =>
      window.reply({ text: "", status: "error", detail: "Sol lost its way." }),
    );
    await w.page.getByText("Sol lost its way.").waitFor();
    // The first answer is still there to read.
    assert.equal(await w.page.locator(".point-answer strong").count(), 1);
    await w.button("Edit and ask again").click();
    assert.equal(await w.question.inputValue(), "And if I press it?");
    assert.equal((await w.get("sent")).length, 2);
    await w.question.fill("");
    // Another place is another picture.
    await w.page.keyboard.press("Escape");
    await w.drag([0.1, 0.15], [0.35, 0.4]);
    await w.ready();
    await w.page.keyboard.press("Enter");
    await w.page.waitForFunction(() => window.sent.length === 3);
    sent = await w.get("sent");
    assert.deepEqual([sent[2].text, sent[2].files], ["What is this?", ["p2"]]);
    await w.button("Continue in chat").click();
    assert.equal(await w.get("closes"), 1);
    return w;
  },
  // The question stays off the mark, inside the window, wherever it is.
  async "beside the mark"() {
    for (const [theme, width] of [
      ["dark", 1200],
      ["light", 900],
      ["light", 390],
    ]) {
      const w = await open({}, { theme, width });
      await w.still();
      for (const [x, y] of [
        [0.02, 0.03],
        [0.97, 0.04],
        [0.5, 0.5],
        [0.03, 0.96],
        [0.97, 0.97],
      ]) {
        await w.click(x, y);
        await w.page
          .locator(".point-ring")
          .waitFor()
          .catch(() => assert.fail(`${width} ${x} ${y} can't be pressed`));
        await w.ready();
        await w.page.waitForTimeout(230);
        const [ring, ask, dialog, still, overflow] = await w.page.evaluate(
          () => {
            const d = document.querySelector("[role=dialog]");
            return [
              ...[
                ".point-ring",
                ".point-ask",
                "[role=dialog]",
                ".point-stage",
              ].map((q) =>
                document.querySelector(q).getBoundingClientRect().toJSON(),
              ),
              d.scrollWidth - d.clientWidth,
            ];
          },
        );
        const apart =
          ask.left >= ring.right ||
          ask.right <= ring.left ||
          // The picture cuts off what sticks out of it.
          ask.top >= Math.min(ring.bottom, still.bottom) ||
          ask.bottom <= ring.top;
        assert.ok(apart, `${width} ${x} ${y} covers its mark`);
        assert.ok(overflow <= 1, `${width} scrolls sideways`);
        const middle = (box) => (box.left + box.right) / 2;
        assert.ok(Math.abs(middle(still) - middle(dialog)) < 2, "off centre");
        assert.ok(ask.left >= dialog.left && ask.right <= dialog.right + 1);
        assert.ok(width < 641 || ask.bottom <= dialog.bottom + 1);
        await w.page.keyboard.press("Escape");
        assert.equal(await w.page.locator(".point-ring").count(), 0);
      }
      await w.click(0.8, 0.8);
      await w.ready();
      await w.page.waitForTimeout(230);
      await w.shot("place-" + width);
      await w.page.close();
    }
  },
  // The last words can take longer than a moment.
  async "late words and a cancelled drag"() {
    const w = await open();
    await w.still();
    await w.click(0.3, 0.3);
    await w.button("Ask by voice").click();
    await w.page.waitForFunction(() => window.listening === 1);
    await w.page.evaluate(() => (window.late = true));
    await w.button("Stop voice typing").click();
    await w.page.getByText("Writing down your last words…").waitFor();
    await w.page.waitForTimeout(1300);
    assert.equal(await w.question.inputValue(), "");
    await w.page.evaluate(() => window.landed());
    await w.page.waitForFunction(() => window.listening === 0);
    assert.equal(await w.question.inputValue(), "in red?");
    // Escape in the middle of a drag only takes the drag back.
    await w.page.keyboard.press("Escape");
    await w.page.locator(".point-ring").waitFor({ state: "detached" });
    await w.page.mouse.move(...(await w.at(0.2, 0.2)));
    await w.page.mouse.down();
    await w.page.mouse.move(...(await w.at(0.5, 0.5)), { steps: 3 });
    await w.page.locator(".point-area").waitFor();
    await w.page.keyboard.press("Escape");
    await w.page.locator(".point-area").waitFor({ state: "detached" });
    await w.page.mouse.up();
    assert.equal(await w.page.locator(".point-area,.point-ring").count(), 0);
    assert.equal(await w.get("closes"), 0);
  },
  // What is drawn is what arrives, and its edges can be corrected.
  async "exactly this part"() {
    const w = await open();
    await w.still();
    // Around the red button in the drawing, then its left edge is pulled in.
    const [x, y, X, Y] = [700 / 1024, 520 / 680, 890 / 1024, 570 / 680];
    await w.drag([x, y], [X, Y]);
    await w.ready();
    assert.equal(
      await w.page.locator(".point-bright b").innerText(),
      "Sol gets only this part",
    );
    await w.drag([x, (y + Y) / 2], [740 / 1024, (y + Y) / 2]);
    await w.ready();
    await w.page.waitForTimeout(200);
    await w.shot("corrected");
    await w.page.keyboard.press("Enter");
    await w.page.waitForFunction(() => window.uploads.length === 1);
    const [[width, height]] = await w.get("uploads");
    assert.ok(
      Math.abs(width - 150) <= 2 && Math.abs(height - 50) <= 2,
      [width, height].join(),
    );
  },
  async "previews are off"() {
    const w = await open({ previews: false });
    await w.page.getByRole("button", { name: /Sol’s computer/ }).waitFor();
    assert.deepEqual(await w.get("requests"), []);
  },
  // Escape takes back one thing at a time, and nothing of the chat changes.
  async "cancel and come back"() {
    const w = await open();
    await w.page.evaluate(
      () => (document.querySelector("#chat").scrollTop = 333),
    );
    await w.still();
    await w.page.keyboard.press("ArrowRight");
    await w.page.keyboard.type("why");
    assert.equal(await w.question.inputValue(), "why");
    await w.page.keyboard.press("Escape");
    assert.equal(await w.page.locator(".point-ring").count(), 0);
    assert.equal(await w.question.inputValue(), "why");
    assert.equal(await w.get("closes"), 0);
    await w.page.keyboard.press("Escape");
    assert.equal(await w.get("closes"), 1);
    assert.deepEqual(await w.get("requests"), ["/computer:preview"]);
    assert.equal(
      await w.page.evaluate(() => document.querySelector("#chat").scrollTop),
      333,
    );
    assert.equal(
      await w.page.getByLabel("Draft").inputValue(),
      "Half a thought",
    );
    // The words are still there. The mark and the picture are new.
    await w.page.evaluate(() => window.open_());
    await w.still();
    assert.equal(await w.question.inputValue(), "why");
    assert.equal(await w.page.locator(".point-ring").count(), 0);
    await w.click(0.3, 0.3);
    await w.ready();
    await w.page.keyboard.press("Enter");
    await w.page.waitForFunction(() => window.closes === 2);
    await w.page.evaluate(() => window.open_());
    await w.still();
    assert.equal(await w.question.inputValue(), "");
  },
  // Closing on the way sends nothing and leaves no picture behind.
  async "close while it uploads"() {
    const w = await open({ slow: true });
    await w.still();
    await w.click(0.3, 0.3);
    await w.ready();
    await w.page.keyboard.press("Enter");
    await w.page.waitForFunction(() => window.release);
    await w.page.keyboard.press("Escape");
    assert.equal(await w.get("closes"), 1);
    await w.page.evaluate(() => window.release());
    await w.page.waitForFunction(() =>
      window.requests.includes("/documents:discard"),
    );
    assert.equal((await w.get("sent")).length, 0);
  },
  async "one try is one message"() {
    const w = await open();
    await w.still();
    await w.click(0.3, 0.3);
    await w.page.evaluate(() => (window.lose = true));
    await w.ready();
    await w.page.keyboard.press("Enter");
    await w.page.getByText("Couldn’t confirm delivery.").waitFor();
    await w.page.keyboard.press("Enter");
    await w.page.waitForFunction(() => window.closes === 1);
    const sent = await w.get("sent");
    assert.deepEqual(sent[0], sent[1]);
    assert.equal((await w.get("uploads")).length, 1);
    assert.ok(!(await w.get("requests")).includes("/documents:discard"));
  },
  async "hide, include and preview"() {
    const w = await open({ billed: true, local: true });
    await w.still();
    await w.button("Hide something private").click();
    await w.drag([0.4, 0.4], [0.6, 0.6]);
    await w.drag([0.1, 0.1], [0.2, 0.2]);
    await w.button("Undo hiding").click();
    assert.equal(await w.page.locator(".point-cover").count(), 1);
    await w.button("Hide something private").click();
    await w.drag([0.35, 0.35], [0.65, 0.65]);
    await w.button("Whole picture").click();
    await w.page.getByText("The whole picture is read on this Mac").waitFor();
    await w.page.getByText("Your API provider bills for it.").waitFor();
    await w.ready();
    await w.button("See what goes along").click();
    await w.page.getByAltText("What Sol gets").waitFor();
    // The question grew, so it moves to where all of it can be seen.
    await w.page.waitForFunction(() => {
      const [ask, dialog, area] = [
        ".point-ask",
        "[role=dialog]",
        ".point-area",
      ].map((q) => document.querySelector(q).getBoundingClientRect());
      return (
        ask.height > 200 &&
        ask.bottom <= dialog.bottom &&
        ask.top >= dialog.top &&
        (ask.left >= area.right || ask.right <= area.left)
      );
    });
    await w.shot("preview");
    await w.button("Ask Sol").click();
    await w.page.waitForFunction(() => window.sent.length === 1);
    assert.match((await w.get("sent"))[0].text, /The frame/);
    assert.deepEqual(await w.get("uploads"), [[1024, 680, 17]]);
  },
  // Nobody sends words they haven't seen.
  async "ask by voice"() {
    const w = await open();
    await w.still();
    await w.button("Ask by voice").click();
    await w.page.waitForFunction(() => window.listening === 1);
    await w.page.evaluate(() => window.say("What is this"));
    // Someone can point while they talk.
    await w.click(0.8, 0.8);
    assert.equal(await w.get("listening"), 1);
    // A third one comes just as the last words appear, at any computer speed.
    await w.page.evaluate(() => {
      const box = document.querySelector(".point-ask textarea");
      const wait = () => {
        if (!box.value.includes("in red?")) return requestAnimationFrame(wait);
        window.early = box.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
          }),
        )
          ? "ignored"
          : "taken";
      };
      wait();
    });
    // Return twice in a hurry stops, and still sends nothing.
    await w.page.keyboard.press("Enter");
    await w.page.keyboard.press("Enter");
    await w.page.waitForFunction(() => window.listening === 0);
    assert.equal(await w.question.inputValue(), "What is this in red?");
    await w.page.getByText("Check the words, then press Return").waitFor();
    assert.equal(await w.get("early"), "taken");
    assert.equal((await w.get("sent")).length, 0);
    // They can be corrected right away.
    assert.ok(await w.question.evaluate((e) => e === document.activeElement));
    await w.ready();
    await w.page.waitForTimeout(520);
    await w.shot("voice");
    await w.question.press("Enter");
    await w.page.waitForFunction(() => window.sent.length === 1);
    assert.match((await w.get("sent"))[0].text, /^What is this in red\?/);
  },
  async "voice ends with Escape and with the window"() {
    const w = await open();
    await w.still();
    await w.click(0.3, 0.3);
    await w.button("Ask by voice").click();
    await w.page.waitForFunction(() => window.listening === 1);
    await w.page.keyboard.press("Escape");
    await w.page.waitForFunction(() => window.listening === 0);
    assert.equal(await w.page.locator(".point-ring").count(), 1);
    await w.button("Ask by voice").click();
    await w.page.waitForFunction(() => window.listening === 1);
    await w.button("Close").click();
    await w.page.waitForFunction(() => window.listening === 0);
    assert.equal((await w.get("sent")).length, 0);
  },
  // A computer that is off is never started by opening this.
  async "computer is off"() {
    const w = await open({ on: false });
    const start = w.page.getByRole("button", { name: /Sol’s computer/ });
    await start.waitFor();
    await w.shot("sources");
    assert.deepEqual(await w.get("requests"), ["/computer:preview"]);
    await start.click();
    await w.still();
    assert.deepEqual(await w.get("requests"), [
      "/computer:preview",
      "/computer:frame",
    ]);
    await w.click(0.4, 0.4);
    await w.button("Take a new still").click();
    await w.page.locator(".point-ring").waitFor({ state: "detached" });
  },
  // Only a press asks to share, and sharing is over before anything is shown.
  async "share a window"() {
    const w = await open({ none: true, share: true });
    const share = w.page.getByRole("button", { name: /A window or screen/ });
    await share.waitFor();
    assert.equal(await w.get("wanted"), undefined);
    assert.deepEqual(await w.get("requests"), []);
    await w.page.evaluate(() => (window.deny = true));
    await share.click();
    await w.page.getByText("Nothing was shared.").waitFor();
    await w.page.evaluate(() => (window.deny = false));
    await share.click();
    await w.still();
    assert.deepEqual(await w.get("wanted"), { video: true, audio: false });
    assert.equal(await w.get("stopped"), 1);
    await w.page.getByText("Your window or screen").waitFor();
    assert.deepEqual(await w.get("requests"), []);
    await w.button("Look at something else").click();
    await share.waitFor();
  },
  async "busy bot"() {
    const w = await open({ blocked: "Wait for this bot to finish." });
    await w.still();
    await w.click(0.5, 0.5);
    await w.page.getByText("Wait for this bot to finish.").waitFor();
    await w.page.waitForFunction(
      () => !document.querySelector(".point-thumb").disabled,
    );
    await w.question.press("Enter");
    assert.ok(await w.button("Ask Sol").isDisabled());
    await w.button("Add to message").click();
    assert.match((await w.get("draft"))[1], /ring/);
    assert.deepEqual(await w.get("requests"), ["/computer:preview"]);
  },
};
try {
  const only = process.argv[2];
  const results = await Promise.allSettled(
    Object.entries(checks)
      .filter(([name]) => !only || name.includes(only))
      .map(async ([name, check]) => {
        await check();
        console.log("ok", name);
      }),
  );
  const failed = results.filter((r) => r.status === "rejected");
  for (const { reason } of failed) console.error(reason.stack?.slice(0, 900));
  if (failed.length) process.exitCode = 1;
} finally {
  await browser.close();
}
