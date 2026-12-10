const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const page = readFileSync(process.argv[2], "utf8");
const script = page.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];

function openBom(scannerConfig) {
  const input = new EventTarget();
  input.value = "";
  const document = {
    head: {appendChild() {}},
    createElement: () => ({style: {}, getContext: () => ({})}),
    getElementById: () => input,
    addEventListener() {}
  };
  const window = {
    document,
    navigator: {},
    PointerEvent: Event,
    matchMedia: () => ({addListener() {}})
  };
  const bom = vm.createContext({window, document});
  vm.runInContext(script, bom);
  bom.config.barcode_scanner = scannerConfig;

  // Use the real load handler, filter and generated data without drawing the board.
  for (const name of ["initRender", "initStorage", "initDefaults", "initUtils",
    "cleanGutters", "populateMetadata", "hideNetlistButton", "setBomCheckboxes",
    "changeBomLayout"]) {
    bom[name] = () => {};
  }
  let matches;
  bom.populateBomTable = () => {
    matches = bom.pcbdata.bom.both.filter(bom.entryMatches).map(row => row[0][0]);
  };
  window.onload();

  const oninput = page.match(/id="filter"[^>]*oninput="([^"]+)"/)[1];
  const manualInput = vm.runInContext(`(function () { ${oninput}; })`, bom);
  function type(value) {
    input.value = value;
    manualInput.call(input);
  }

  let timeStamp = 0;
  function key(key, delay = 5, modifiers = {}) {
    timeStamp += delay;
    const event = new Event("keydown", {cancelable: true});
    Object.defineProperty(event, "timeStamp", {value: timeStamp});
    Object.assign(event, {key, getModifierState: () => false}, modifiers);
    if (input.dispatchEvent(event) && key.length === 1 && key >= " " &&
        !event.ctrlKey && !event.altKey && !event.metaKey) {
      type(input.value + key);
    }
    return event.defaultPrevented;
  }
  return {
    input, bom, type, key,
    get matches() { return Array.from(matches); },
    paste(data) {
      const event = new Event("paste", {cancelable: true});
      event.clipboardData = {getData: () => data};
      if (input.dispatchEvent(event)) {
        type(input.value + data.replace(/[\r\n]/g, ""));
      }
      return event.defaultPrevented;
    },
    scan(data, suffix = "Enter", delay = 5) {
      for (const character of data) {
        key(character, delay);
      }
      return key(suffix, delay);
    }
  };
}

test("extracts part numbers from supported supplier payloads", () => {
  const {bom: {extractMPN}} = openBom();
  const cases = [
    ["Q100\x1d1PSTM32F407VGT6\x1dK123456", "STM32F407VGT6"],
    ["Q50\x1d1PGRM188R71C104KA01D\x1dK123456", "GRM188R71C104KA01D"],
    ["[)>\x1e06\x1dP296-NE555DR-ND\x1d1PNE555DR\x1dQ50\x1dK123456\x1e\x04\r", "NE555DR"],
    ["QTY:100 PO:123456 PN:BC847B CoO:CN", "BC847B"],
    ["QTY:100\x1dPO:123456\x1dPN:BC847B\x1dCoO:CN\r", "BC847B"],
    ["PN:BC847B\x04", "BC847B"],
    ["[)>\x1e061Pabc-A/b.c,d+e#f:g\x1e\x04\r\n", "abc-A/b.c,d+e#f:g"],
    ["1Pabc\u00a0d\x1dPsku", "abc\u00a0d"],
    ["\x1d1P  ABC / D  \x1e\x04\n", "ABC / D"],
    ["Psku\x1d1PNE555DR", "NE555DR"],
    ["1PNE555DR", "NE555DR"],
    ["PN:BC847B\x1d1PNE555DR", "NE555DR"],
    ["1P\x1dPN: BC847B", "BC847B"],
    ["[)>\x1e06\x1dPsku\x1e\x04", null],
    ["PN: CoO:CN", null],
    ["1P \x1dPN:\x04", null],
    ["1P\x00", null],
    ["not a barcode", null],
    ["", null],
    [null, null],
    [{}, null]
  ];
  for (const [payload, expected] of cases) {
    assert.equal(extractMPN(payload), expected, JSON.stringify(payload));
  }
});

test("recognized pastes replace the filter and search exported custom fields", () => {
  const page = openBom();
  page.bom.settings.hiddenColumns = ["MPN", "Supplier code"];
  page.type("NE555DR");
  assert.deepEqual(page.matches, []);
  assert.equal(page.paste("[)>\x1e06\x1dPsku\x1d1PNE555DR\x1e\x04"), true);
  assert.equal(page.input.value, "NE555DR");
  assert.deepEqual(page.matches, ["U1"]);
  assert.equal(page.paste("QTY:10 PN:BC847B"), true);
  assert.equal(page.input.value, "BC847B");
  assert.deepEqual(page.matches, ["Q1"]);
  page.type("BC847B");
  assert.deepEqual(page.matches, []);
});

test("ordinary pastes and manual searches continue to use normal input", () => {
  const page = openBom();
  assert.equal(page.paste("1PS76SB10"), false);
  assert.equal(page.input.value, "1PS76SB10");
  assert.deepEqual(page.matches, ["Q1"]);
  for (const query of ["u1", "555 timer", "soic-8"]) {
    page.type(query);
    assert.deepEqual(page.matches, ["U1"]);
  }
  page.type("");
  assert.equal(page.scan("QTY:10 PN:BC847B", "Enter", 110), false);
  assert.equal(page.input.value, "QTY:10 PN:BC847B");
  page.type("");
  assert.equal(page.scan("1PS76SB10"), false);
  assert.deepEqual(page.matches, ["Q1"]);
});

test("rapid HID scans replace the filter each time and handle Enter and CR", () => {
  const page = openBom();
  page.type("U1");
  assert.equal(page.scan("Q10\x1d1PNE555DR"), true);
  assert.equal(page.input.value, "NE555DR");
  assert.deepEqual(page.matches, ["U1"]);
  assert.equal(page.scan("QTY:10 PN:BC847B", "\r"), true);
  assert.equal(page.input.value, "BC847B");
  assert.deepEqual(page.matches, ["Q1"]);
});

test("HID accepts configured separators, a required prefix and a slower key rate", () => {
  const page = openBom({
    prefix: "~SCAN~",
    group_separator: "~GS~",
    record_separator: "~RS~",
    end_of_transmission: "~EOT~",
    max_key_gap_ms: 100
  });
  assert.equal(page.scan("Q10~GS~1PNE555DR"), false);
  assert.equal(page.scan("~SCAN~[)>~RS~06~GS~Psku~GS~1PNE555DR~RS~~EOT~", "Enter", 75), true);
  assert.equal(page.input.value, "NE555DR");
  assert.equal(page.scan("~SCAN~1P1PS76SB10"), true);
  assert.equal(page.input.value, "1PS76SB10");
});

test("HID discards unfinished scans when focus changes or a shortcut is used", () => {
  const page = openBom();
  for (const interrupt of [
    () => page.input.dispatchEvent(new Event("blur")),
    () => page.input.dispatchEvent(new Event("compositionstart")),
    () => assert.equal(page.key("a", 5, {ctrlKey: true}), false)
  ]) {
    for (const character of "Q10\x1d1PNE555DR") {
      page.key(character);
    }
    interrupt();
    assert.equal(page.key("Enter"), false);
  }
});
