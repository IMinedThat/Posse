import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  add,
  compose,
  describe,
  explain,
  fieldName,
  full,
  line,
  nameless,
  outline,
  rehearsal,
  remove,
  restore,
  reword,
  seen,
  slot,
  spoken,
  target,
  tidy,
  unclear,
  type Input,
  type Step,
} from "../ui/demonstration.ts";
import { fill, inputs, procedure } from "../ui/procedure.ts";

const show = (actions: [Input, unknown][]) =>
  actions.reduce<Step[]>((steps, [input, answer]) => {
    const step = seen(input, answer);
    return step && step !== "pause" ? add(steps, step) : steps;
  }, []);
const click = (x: number, y: number, button = 1): Input => ({
  kind: "click",
  button,
  x,
  y,
});

test("A demonstration becomes plain steps without the typed text", () => {
  const typed = { kind: "text", text: "hunter2 quarterly" } as Input;
  const steps = show([
    [click(10, 10), "Reports"],
    [typed, "typed"],
    [typed, "typed"],
    [{ kind: "key", key: "Tab" }, "position"],
    [{ kind: "key", key: "Tab" }, "position"],
    [{ kind: "key", key: "BackSpace" }, "position"],
    [{ kind: "key", key: "ctrl+v" }, "position"],
    [{ kind: "key", key: "ctrl+alt+k" }, "position"],
    [click(1, 1, 5), true],
    [click(1, 1, 5), true],
    [click(40, 41, 3), "position"],
  ]);
  assert.equal(
    compose(steps, "Open the browser"),
    [
      "Open the browser",
      "Click Reports",
      "Type {{text}}",
      "Press Tab 2 times",
      "Paste with Ctrl+V",
      "Scroll down",
      "Right-click at 40, 41 — describe the target",
    ].join("\n"),
  );
  assert.doesNotMatch(JSON.stringify(steps), /hunter2|quarterly/);
});
test("Private screens and unknown names are never written down", () => {
  assert.equal(seen(click(1, 1), "pause"), "pause");
  assert.equal(seen({ kind: "text" }, "pause"), "pause");
  assert.equal(seen({ kind: "key", key: "Tab" }, "pause"), "pause");
  // Only names from the fixed list, whatever a guest might answer.
  const [step] = show([[click(7, 8), "Ana Example, balance 400"]]);
  assert.equal(line(step), "Click at 7, 8 — describe the target");
  assert.equal(seen({ kind: "key", key: "p" }, "position"), undefined);
});
test("The person's words name clicks and boxes", () => {
  let steps = show([
    [click(1, 2), "position"],
    [{ kind: "text" }, "typed"],
    [{ kind: "key", key: "Tab" }, "position"],
    [{ kind: "text" }, "typed"],
  ]);
  assert.deepEqual(inputs(compose(steps)), ["text", "text_2"]);
  assert.ok(unclear(line(steps[0])));
  steps = steps.map((s, i) =>
    i === 0 && "words" in s
      ? { ...s, words: "click on the blue\nExport button" }
      : i === 1 && "words" in s
        ? { ...s, words: "Report’s name!" }
        : s,
  );
  assert.equal(line(steps[0]), "Click the blue Export button");
  assert.deepEqual(inputs(compose(steps)), ["reports_name", "text_2"]);
  for (const odd of ["  ", "2026", "日本", "a".repeat(90), "x _"])
    assert.match(
      "{{" + (slot(odd) || "text") + "}}",
      /^\{\{[a-z]\w{0,39}\}\}$/,
    );
});
test("Explanations stay with their step and refuse secrets", () => {
  const steps = show([[click(1, 1), "Export"]]);
  assert.equal(
    compose(explain(steps, " Only \n last week ")!),
    "Click Export\nNote: Only last week",
  );
  assert.equal(explain(steps, "password: hunter2"), undefined);
  assert.equal(explain(steps, "   "), undefined);
  assert.equal(full(steps), false);
  assert.equal(full(steps, "a".repeat(2700)), true);
  assert.deepEqual(
    rehearsal(
      "Requires: Workspace clock\nClick Export\nNote: Send nothing\n\nExample: Friday\nCheck it",
    ),
    ["Click Export\nNote: Send nothing", "Check it"],
  );
});
test("Own words can be changed, what was recorded can't", () => {
  let steps = show([
    [click(1, 1), "Export"],
    [click(5, 5), "position"],
    [{ kind: "text" }, "typed"],
  ]);
  steps = explain(steps, "Only last week", steps[0].id)!;
  steps = describe(steps, "Click the total")!;
  const [export_, note, place, typed, told] = steps;
  assert.equal(reword(steps, told.id, "password: hunter2"), undefined);
  assert.equal(reword(steps, told.id, " \n "), undefined);
  assert.deepEqual(reword(steps, export_.id, "Click Send"), steps);
  steps = reword(steps, note.id, "This\nweek")!;
  steps = reword(steps, told.id, "Read the total")!;
  // A password as the name of a step stays out of the task as well.
  steps = steps.map((s) =>
    s.id === place.id || s.id === typed.id
      ? { ...s, words: "password: hunter2" }
      : s,
  ) as Step[];
  assert.equal(
    compose(steps),
    [
      "Click Export",
      "Note: This week",
      "Click at 5, 5 — describe the target",
      "Type {{text}}",
      "Read the total",
    ].join("\n"),
  );
});
test("Notes, undo and steps in the person's own words keep their place", () => {
  let steps = show([
    [click(1, 1), "Export"],
    [click(2, 2), "Save"],
  ]);
  steps = explain(steps, "Both", steps[1].id)!;
  steps = explain(steps, "The blue one", steps[0].id)!;
  steps = explain(steps, "Not the grey one", steps[0].id)!;
  const text =
    "Click Export\nNote: The blue one\nNote: Not the grey one\nClick Save\nNote: Both";
  assert.equal(compose(steps), text);
  const { steps: rest, gone } = remove(steps, steps[0].id);
  assert.equal(compose(rest), "Click Save\nNote: Both");
  const back = restore(add(rest, { kind: "say", text: "Press Tab" }), gone);
  assert.equal(compose(back), text + "\nPress Tab");
  assert.equal(new Set(back.map((s) => s.id)).size, back.length);
  assert.equal(
    compose(remove(steps, steps[1].id).steps).includes("blue"),
    false,
  );
  assert.equal(
    compose(describe([], " Ask me \n to sign in ")!),
    "Ask me to sign in",
  );
  assert.equal(describe([], "password: hunter2"), undefined);
});
test("Two quick clicks are one, and only right after the first", () => {
  const double = seen({ ...click(1, 1), double: true }, true) as Parameters<
    typeof add
  >[1];
  const named = add(show([[click(1, 1), "Open"]]), double);
  assert.equal(compose(named), "Double-click Open");
  assert.equal(compose(add(named, double)), "Double-click Open");
  const place = add(show([[click(4, 5), "position"]]), double);
  assert.ok(unclear(compose(place)));
  assert.equal(nameless(compose(place)), "Double-click without a name");
  assert.deepEqual(add([], double), []);
});
test("Steps are counted like a dry run goes through them", () => {
  const text =
    "Requires: Workspace clock\nNote: Fridays only\nOpen it\nnote: Slowly\n\nCheck: \nStop before: sending\nExample: Friday";
  assert.deepEqual(
    outline(text).map((l) => [l.number, l.tag, l.words]),
    [
      [undefined, "Requires", "Workspace clock"],
      [1, "Note", "Fridays only"],
      [2, undefined, "Open it"],
      [undefined, "Note", "Slowly"],
      [undefined, undefined, ""],
      [3, "Check", ""],
      [4, "Stop before", "sending"],
      [undefined, "Example", "Friday"],
    ],
  );
  assert.equal(rehearsal(text).length, 4);
  assert.doesNotMatch(tidy(text), /Check|\n\n/);
  assert.equal(fieldName("report_name"), "Report name");
  const values = new Map([["a", "one"]]);
  assert.equal(fill("{{a}} and {{b}}", values), "one and {{b}}");
  assert.equal(
    procedure({ name: "x", steps: "{{a}} {{b}}", version: 1 }, values),
    undefined,
  );
});
test("A dry run only compares what the computer can name", () => {
  assert.equal(target("Click Export"), "Export");
  assert.equal(target("right-click save"), "save");
  assert.equal(target("Click the blue Export button"), undefined);
  assert.equal(target("Double-click Open"), "Open");
  // A place on the screen has no name to compare.
  assert.equal(target("Click at 4, 5 — describe the target"), undefined);
  assert.equal(target("Press Tab"), undefined);
});
test("Asking to teach names the task or brings its steps", () => {
  assert.deepEqual(spoken("teach a task"), { name: "", steps: "" });
  assert.deepEqual(spoken("Teach you how to export the weekly report."), {
    name: "export the weekly report",
    steps: "",
  });
  assert.equal(
    spoken("teach a task: Open the list and review it").steps,
    "Open the list and review it",
  );
  assert.ok(spoken("teach you to open the list, then save it").steps);
});

// The real recorder with a pretend screen reader. No display is involved.
test("The computer reports typing without reading it and stops on private screens", () => {
  const out = execFileSync(
    "python3",
    [
      "-I",
      "-c",
      `
import ast,json,re,sys,types
source=open(sys.argv[1]).read()
keep=[n for n in ast.parse(source).body if getattr(n,'name','')=='teaching' or isinstance(n,ast.Assign) and n.targets[0].id=='SENSITIVE']
class Box:
    x=y=0
    width=height=100
class Node(list):
    def __init__(self,role,name='',focused=False,children=()):
        super().__init__(children); self.role=role; self.name=name; self.focused=focused
    def __bool__(self): return True
    def getRoleName(self): return self.role
    def getState(self): return self
    def contains(self,state): return state!='focused' or self.focused
    def queryComponent(self): return self
    def getExtents(self,_): return Box()
    def queryText(self): raise AssertionError('read a value')
class Typed(dict):
    def __getitem__(self,key):
        assert key!='text','looked at the text'
        return super().__getitem__(key)
    def get(self,key,default=None):
        assert key!='text','looked at the text'
        return super().get(key,default)
def ask(title,nodes,**data):
    at=types.ModuleType('pyatspi')
    at.STATE_ACTIVE,at.STATE_SHOWING,at.STATE_FOCUSED='active','showing','focused'
    at.DESKTOP_COORDS=0
    root=Node('desktop',children=[Node('frame',children=nodes)])
    at.Registry=types.SimpleNamespace(getDesktop=lambda _:root)
    sys.modules['pyatspi']=at
    scope=dict(re=re,find=lambda app:'1' if app=='chromium' else None,x=lambda *a,**k:'1' if a[0]=='getactivewindow' else title)
    exec(compile(ast.Module(keep,[]),'screen','exec'),scope)
    return scope['teaching'](Typed(data))
text=dict(kind='text',text='private words')
at=dict(kind='click',x=5,y=5,button=1)
print(json.dumps([
 ask('Weekly report',[Node('entry','Report name',True)],**text),
 ask('Blog index',[Node('entry','Search',True)],**text),
 ask('Sign in - Example',[Node('entry','Email',True)],**text),
 ask('Example',[Node('entry','Card number',True)],**text),
 ask('Example',[Node('entry','Name',True),Node('password text')],**text),
 ask('Example',[Node('push button','Export')],**at),
 ask('Example',[Node('push button','Ana Example')],**at),
 ask('Example',[Node('push button','Pay now')],**at),
]))
`,
      "computers/screen.py",
    ],
    { encoding: "utf8" },
  );
  assert.deepEqual(JSON.parse(out), [
    "typed",
    "typed",
    "pause",
    "pause",
    "pause",
    "Export",
    "position",
    "pause",
  ]);
});
