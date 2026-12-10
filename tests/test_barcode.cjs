const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const page = readFileSync(process.argv[2], "utf8");
const script = page.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];

class TextInput extends EventTarget {
  constructor() {
    super();
    this.value = "";
  }

  get value() {
    return this.text;
  }

  set value(value) {
    this.text = value.replace(/[\r\n]/g, "");
    this.setSelectionRange(this.text.length, this.text.length);
  }

  setSelectionRange(start, end) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  select() {
    this.setSelectionRange(0, this.value.length);
  }

  setRangeText(value, start, end) {
    this.value = this.value.slice(0, start) + value + this.value.slice(end);
    const caret = start + value.replace(/[\r\n]/g, "").length;
    this.setSelectionRange(caret, caret);
  }

  insert(value) {
    this.setRangeText(value, this.selectionStart, this.selectionEnd);
    this.dispatchEvent(new Event("input"));
  }
}

function openBom(scannerConfig) {
  const filter = new TextInput();
  const scanner = new TextInput();
  const status = {textContent: ""};
  const elements = {filter, "scanner-input": scanner, "scanner-status": status};
  const document = {
    head: {appendChild() {}},
    activeElement: scanner,
    createElement: () => ({style: {}, getContext: () => ({})}),
    getElementById: id => elements[id] || {},
    addEventListener() {}
  };
  filter.focus = () => { document.activeElement = filter; };
  scanner.focus = () => { document.activeElement = scanner; };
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
  filter.addEventListener("input", vm.runInContext(`(function () { ${oninput}; })`, bom));
  function type(value) {
    filter.value = value;
    filter.dispatchEvent(new Event("input"));
  }

  let timeStamp = 0;
  function key(key, delay = 5, modifiers = {}) {
    timeStamp += delay;
    const event = new Event("keydown", {cancelable: true});
    Object.defineProperty(event, "timeStamp", {value: timeStamp});
    Object.assign(event, {key, getModifierState: () => false}, modifiers);
    if (scanner.dispatchEvent(event) && key.length === 1 && key >= " " &&
        !event.ctrlKey && !event.altKey && !event.metaKey) {
      scanner.insert(key);
    }
    return event.defaultPrevented;
  }
  return {
    filter, scanner, status, document, bom, type, key,
    get matches() { return Array.from(matches); },
    paste(data, input = scanner) {
      const event = new Event("paste", {cancelable: true});
      event.clipboardData = {getData: () => data};
      if (input.dispatchEvent(event)) {
        input.insert(data);
      }
      return event.defaultPrevented;
    },
    scan(data, suffix = "Enter", delay = 5) {
      for (const character of data) {
        key(character, delay);
      }
      key(suffix, delay);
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

test("the dedicated scanner field is exposed in the generated BOM", () => {
  assert.match(page, /<label\b[^>]*for="scanner-input"/);
  assert.match(page, /<input\b[^>]*id="scanner-input"/);
  assert.match(page, /id="scanner-status"/);
});

test("scanner pastes replace the filter and search exported custom fields", () => {
  const page = openBom();
  page.bom.settings.hiddenColumns = ["MPN", "Supplier code"];
  page.type("NE555DR");
  assert.deepEqual(page.matches, []);
  assert.equal(page.paste("[)>\x1e06\x1dPsku\x1d1PNE555DR\x1e\x04"), true);
  assert.equal(page.filter.value, "NE555DR");
  assert.equal(page.scanner.value, "");
  assert.deepEqual(page.matches, ["U1"]);
  assert.equal(page.paste("QTY:10\nPN:BC847B"), true);
  assert.equal(page.filter.value, "BC847B");
  assert.deepEqual(page.matches, ["Q1"]);
  page.type("BC847B");
  assert.deepEqual(page.matches, []);
});

test("Filter searches manual input and pastes literally", () => {
  const page = openBom();
  assert.equal(page.paste("1PS76SB10", page.filter), false);
  assert.equal(page.filter.value, "1PS76SB10");
  assert.deepEqual(page.matches, ["Q1"]);
  for (const query of ["u1", "555 timer", "soic-8"]) {
    page.type(query);
    assert.deepEqual(page.matches, ["U1"]);
  }
  page.type("");
  assert.equal(page.paste("QTY:10 PN:BC847B", page.filter), false);
  assert.equal(page.filter.value, "QTY:10 PN:BC847B");
  assert.equal(page.scanner.value, "");
  assert.deepEqual(page.matches, []);
});

test("the scanner waits for Enter or CR and keeps focus for repeated scans", () => {
  const page = openBom();
  page.type("Q1");
  for (const key of "Q10\x1d1PNE555DR") {
    page.key(key, 150);
  }
  assert.equal(page.scanner.value, "Q10\x1d1PNE555DR");
  assert.equal(page.filter.value, "Q1");
  assert.deepEqual(page.matches, ["Q1"]);

  page.key("Enter", 150);
  assert.equal(page.filter.value, "NE555DR");
  assert.deepEqual(page.matches, ["U1"]);
  assert.equal(page.scanner.value, "");
  assert.equal(page.document.activeElement, page.scanner);

  page.scan("QTY:10 PN:BC847B", "\r");
  assert.equal(page.filter.value, "BC847B");
  assert.deepEqual(page.matches, ["Q1"]);
  assert.equal(page.scanner.value, "");
});

test("Honeywell keyboard separators recover the DigiKey MPN inside an ISO envelope", () => {
  const page = openBom();
  const label = "[)>\x1e06PBK-912-ND\x1d1PBK-912\x1d30PBK-912-ND\x1dQ5\x1e";
  const separatorKeys = {"\x1d": "F8", "\x1e": "F9"};
  const keys = Array.from(label, key => separatorKeys[key] || key);

  assert.equal(page.key("F8"), false);
  assert.equal(page.key("F9"), false);
  page.scan(keys);
  assert.equal(page.filter.value, "BK-912");
  assert.deepEqual(page.matches, ["BT1"]);

  const stripped = label.replace(/[\x1d\x1e]/g, "");
  page.scan(stripped);
  assert.equal(page.scanner.value, stripped);
  assert.equal(page.filter.value, "BK-912");
  assert.deepEqual(page.matches, ["BT1"]);
  assert.ok(page.status.textContent);

  page.scan("QTY:10 PN:BC847B");
  assert.equal(page.filter.value, "BC847B");
  assert.equal(page.scanner.value, "");
  assert.equal(page.status.textContent, "");
});

test("invalid scanner pastes remain available for diagnosis without affecting the filter", () => {
  const page = openBom();
  page.type("U1");
  page.paste("Unrecognized package label");
  assert.equal(page.scanner.value, "Unrecognized package label");
  assert.equal(page.filter.value, "U1");
  assert.deepEqual(page.matches, ["U1"]);
  assert.ok(page.status.textContent);
});

test("mapped function keys can be customized for scanners with a prefix", () => {
  const page = openBom({
    prefix: "~SCAN~",
    separator_keys: {F7: "\x1d"}
  });
  page.scan([..."~SCAN~Q5", "F7", ..."1PBK-912"]);
  assert.equal(page.filter.value, "BK-912");
});

test("configured printable control names and suffix work for scan and paste", () => {
  const page = openBom({
    group_separator: "[GS]",
    record_separator: "[RS]",
    end_of_transmission: "[EOT]",
    text_suffix: "[CR]"
  });
  const label = "[)>[RS]06PBK-912-ND[GS]1PBK-912[GS]30PBK-912-ND[RS][EOT][CR]";
  for (const character of label.slice(0, -1)) {
    page.key(character);
  }
  assert.equal(page.filter.value, "");
  page.key("]");
  assert.equal(page.filter.value, "BK-912");
  assert.equal(page.scanner.value, "");
  assert.equal(page.paste(label), true);
  assert.equal(page.filter.value, "BK-912");
});

test("HID accepts configured separators and requires a configured prefix", () => {
  const page = openBom({
    prefix: "~SCAN~",
    group_separator: "~GS~",
    record_separator: "~RS~",
    end_of_transmission: "~EOT~"
  });
  page.scan("Q10~GS~1PNE555DR");
  assert.equal(page.filter.value, "");
  assert.equal(page.scanner.value, "Q10~GS~1PNE555DR");
  page.scan("~SCAN~[)>~RS~06~GS~Psku~GS~1PNE555DR~RS~~EOT~");
  assert.equal(page.filter.value, "NE555DR");
  page.scan("~SCAN~1P1PS76SB10");
  assert.equal(page.filter.value, "1PS76SB10");
});

test("scanner shortcuts and IME events keep their normal behavior", () => {
  const page = openBom();
  for (const character of "Q10\x1d1PNE555DR") {
    page.key(character);
  }
  assert.equal(page.key("a", 5, {ctrlKey: true}), false);
  assert.equal(page.key("Enter", 5, {isComposing: true}), false);
  assert.equal(page.filter.value, "");
  assert.equal(page.scanner.value, "Q10\x1d1PNE555DR");
  page.key("Enter");
  assert.equal(page.filter.value, "NE555DR");
});
