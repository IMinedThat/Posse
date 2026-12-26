// Runs only in the hidden desktop check against a disposable controller.
window.addEventListener("DOMContentLoaded", async () => {
  let phase = "initializing";
  const progress = (name) => {
    phase = name;
    document.title = "Checking " + name;
  };
  const wait = (probe) =>
    new Promise((resolve) => {
      const diagnostic = setTimeout(() => {
        const connection = document.querySelector(
          '[aria-label="Review model and connection"]',
        )?.textContent;
        document.title =
          "Waiting for " +
          phase +
          " (8s) · " +
          (connection || "no connection") +
          " · replies " +
          document.querySelectorAll(".turn .response .reply").length +
          " · busy " +
          Boolean(document.querySelector('button[aria-label="Stop"]'));
      }, 8000);
      const observer = new MutationObserver(check);
      function check() {
        const value = probe();
        if (value) {
          clearTimeout(diagnostic);
          observer.disconnect();
          resolve(value);
        }
      }
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      check();
    });
  const chat = async (bot) => {
    progress(bot);
    await wait(() =>
      document
        .querySelector('[aria-label="Review model and connection"]')
        ?.textContent.includes("Qwen 2.5"),
    );
    await wait(() =>
      document.querySelector(".chat-name")?.textContent.includes(bot),
    );
    progress("avatar " + bot);
    // Reports only. Older systems can't listen, and nothing here may ask for
    // the microphone. The pauses let the voice list load and the title be seen.
    speechSynthesis.getVoices();
    await new Promise((r) => setTimeout(r, 500));
    progress(
      "calls " +
        isSecureContext +
        " " +
        !!navigator.mediaDevices?.getUserMedia +
        " " +
        !!document.querySelector('[aria-label="Start voice call"]') +
        " " +
        speechSynthesis.getVoices().filter((v) => v.localService).length,
    );
    await new Promise((r) => setTimeout(r, 200));
    document.querySelector('[aria-label="Show details"]')?.click();
    await wait(() => document.querySelector("header .face svg"));
    document.title = "Typing " + bot;
    const input = document.querySelector(".composer textarea");
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    ).set.call(input, "What is the capital of France? Answer in one word.");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    (
      await wait(() =>
        document.querySelector('button[aria-label="Send"]:enabled'),
      )
    ).click();
    phase = "reply from " + bot;
    document.title = "Waiting for " + bot;
    if (bot === "Chief of Staff") {
      // Mac notifications are switched on for this one reply. The window only
      // reports what it would have shown.
      if (navigator.platform.startsWith("Mac")) localStorage.alerts = "on";
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "2",
          metaKey: true,
          bubbles: true,
        }),
      );
      await wait(() =>
        document.querySelector("header")?.textContent.includes("AI Scout"),
      );
      const notice = await wait(() =>
        document.querySelector(".task-alerts button"),
      );
      if (!notice.textContent.includes("Reply ready"))
        throw Error("Unexpected notification");
      if (navigator.platform.startsWith("Mac"))
        await wait(() => document.body.dataset.badge);
      if (navigator.platform.startsWith("Mac")) {
        await wait(() => document.body.dataset.notified);
        localStorage.removeItem("alerts");
        if (document.body.dataset.notified !== "1")
          throw Error("One reply was announced more than once");
      }
      notice.click();
      await wait(() =>
        document
          .querySelector("header")
          ?.textContent.includes("Chief of Staff"),
      );
    }
    await wait(
      () =>
        document.querySelector(".turn .response .reply")?.textContent.trim() &&
        !document.querySelector('button[aria-label="Stop"]'),
    );
  };
  try {
    progress("context menu release");
    const chief = await wait(() => document.querySelector(".chief"));
    const fire = (node, type) =>
      node.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: 80,
          clientY: 100,
        }),
      );
    if (fire(chief, "contextmenu")) throw Error("Missing bot menu");
    const menu = await wait(() =>
      document.querySelector(".bot-menu:popover-open"),
    );
    fire(chief, "mouseup");
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (
      !menu.matches(":popover-open") ||
      fire(document.querySelector(".direct article"), "contextmenu")
    )
      throw Error("Unexpected native menu");
    menu.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    if (document.documentElement.classList.contains("mac-titlebar")) {
      progress("title-bar dragging");
      let denied;
      const refuse = (e) => (denied = String(e.reason));
      window.addEventListener("unhandledrejection", refuse);
      // The native drag handler claims the press only over an empty title bar.
      const drags = (node) =>
        !node.dispatchEvent(
          new MouseEvent("mousedown", {
            bubbles: true,
            cancelable: true,
            composed: true,
            button: 0,
            detail: 1,
          }),
        );
      const header = await wait(() => document.querySelector(".direct header"));
      if (!drags(header)) throw Error("The title bar does not drag");
      if (drags(header.querySelector("button")))
        throw Error("A title-bar button drags the window");
      await new Promise((resolve) => setTimeout(resolve, 200));
      window.removeEventListener("unhandledrejection", refuse);
      if (denied) throw Error("Dragging was refused: " + denied);
    }
    progress("roster drag and release");
    const scout = await wait(() =>
      document.querySelector('[data-placement="scout"]'),
    );
    const pointer = (type, node, box) =>
      node.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 41,
          pointerType: "mouse",
          isPrimary: true,
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: box.left + box.width / 2,
          clientY: box.top + 12,
        }),
      );
    const destination = chief.getBoundingClientRect();
    pointer("pointerdown", scout, scout.getBoundingClientRect());
    pointer("pointermove", scout, destination);
    if (!document.querySelector(".bot-drag .face"))
      throw Error("Missing drag preview");
    pointer("pointerup", scout, destination);
    await wait(() => document.querySelector('.chief[data-placement="scout"]'));
    if (document.querySelector(".bot-drag"))
      throw Error("Drag preview survived release");
    await new Promise((resolve) => setTimeout(resolve, 30));
    (
      await wait(() =>
        [...document.querySelectorAll("button")].find(
          (b) => b.textContent.trim() === "Undo",
        ),
      )
    ).click();
    await wait(() => document.querySelector('.chief[data-placement="main"]'));
    progress("keyboard placement");
    fire(document.querySelector('[data-placement="scout"]'), "contextmenu");
    const item = (label) =>
      wait(() =>
        [
          ...document.querySelectorAll(
            '.bot-menu:popover-open [role="menuitem"]',
          ),
        ].find((b) => b.textContent.trim() === label),
      );
    (await item("Organize")).focus();
    (await item("Organize")).dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    );
    // The main bot has a fixed position above the ordinary rows.
    if (!(await item("Move up")).disabled)
      throw Error("The first bot can move above the main bot");
    (await item("Make main bot")).click();
    await wait(() => document.querySelector('.chief[data-placement="scout"]'));
    (
      await wait(() =>
        [...document.querySelectorAll("button")].find(
          (b) => b.textContent.trim() === "Undo",
        ),
      )
    ).click();
    await wait(() => document.querySelector('.chief[data-placement="main"]'));
    // Reordering a row can give it focus. Select the intended chat explicitly.
    document.querySelector('.chief[data-placement="main"]').click();
    await wait(() =>
      document
        .querySelector(".chat-name")
        ?.textContent.includes("Chief of Staff"),
    );
    await chat("Chief of Staff");
    [...document.querySelectorAll(".row")]
      .find((row) => row.textContent.includes("AI Scout"))
      .click();
    await chat("AI Scout");
    if (window.checkDesktopComputer) {
      document.title = "Checking Linux desktop";
      const control = (label) =>
        wait(() =>
          [...document.querySelectorAll(".computer button")].find(
            (b) => !b.disabled && b.textContent.trim() === label,
          ),
        );
      document.querySelector('[aria-label="AI Scout’s screen"]').click();
      const image = await wait(() => document.querySelector(".computer img"));
      await image.decode();
      if (image.naturalWidth !== 1024) throw Error();
      (await control("Take control")).click();
      (await control("Return control")).click();
      await control("Take control");
      document.querySelector(".close").click();
      document.title = "Checking complete Linux takeover";
      await wait(() => document.body.dataset.computerChecked);
    }
    progress("task history");
    document.querySelector('[aria-label="Search chats"]').click();
    const task = await wait(() =>
      [...document.querySelectorAll(".task-open")].find(
        (b) =>
          b.textContent.includes("AI Scout") &&
          b.textContent.includes("Completed"),
      ),
    );
    progress("task link");
    task.click();
    await wait(() => document.querySelector(".turn.task-focus"));
    progress("task destination");
    const press = async (label) => {
      progress(label);
      (
        await wait(() =>
          [...document.querySelectorAll("button")].find(
            (b) => !b.disabled && b.textContent.trim() === label,
          ),
        )
      ).click();
    };
    document.querySelector('button[aria-label="Marketplace"]').click();
    (
      await wait(() =>
        [...document.querySelectorAll(".connection")].find((b) =>
          b.textContent.includes("Workspace clock"),
        ),
      )
    ).click();
    await press("Install for all bots");
    await press("Read time");
    await wait(() =>
      document
        .querySelector(".receipt pre")
        ?.textContent.match(/\d{4}-\d\d-\d\dT/),
    );
    await press("Remove");
    await wait(() =>
      document
        .querySelector(".connections [role=status]")
        ?.textContent.includes("Removed"),
    );
    document.querySelector(".close").click();
    phase = "native integration callback";
    document.title = "Checking native integration complete";
    await wait(() => document.body.dataset.integrationChecked);
    document.title = "Workspace ready";
    document.querySelector('[aria-label="Bot settings"]').click();
    (
      await wait(() =>
        document.querySelector('[role="dialog"] [data-page="More settings"]'),
      )
    ).click();
    (
      await wait(() =>
        [...document.querySelectorAll('[role="dialog"] button')].find(
          (b) => b.textContent.trim() === "Export conversation",
        ),
      )
    ).click();
  } catch (e) {
    document.title = "Checking stopped at " + phase + ": " + (e?.message || e);
    await new Promise((resolve) => setTimeout(resolve, 100));
    document.title = "Workspace failed";
  }
});
