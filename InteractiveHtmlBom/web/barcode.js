function extractTmePartNumber(data) {
  // Skip whitespace after PN: only if the next token is not another field.
  const match = data.match(/(?:^|[\s\x00-\x1f\x7f])PN:(?:[ \t\u00a0]+(?![A-Za-z][A-Za-z0-9]*:))?([^\s\x00-\x1f\x7f]+)/);
  return match ? match[1] : null;
}

function extractMPN(rawData) {
  if (typeof rawData !== "string") {
    return null;
  }

  const data = rawData.trim().replace(/^\[\)>\x1e06/, "");
  for (const field of data.split(/[\x04\x1d\x1e\r\n]/)) {
    const trimmed = field.trimStart();
    if (trimmed.startsWith("1P")) {
      const mpn = trimmed.slice(2).trim();
      if (mpn && !/[\x00-\x1f\x7f]/.test(mpn)) {
        return mpn;
      }
    }
  }

  return extractTmePartNumber(data);
}

function bindBarcodeFilter(input, updateFilter, {
  prefix = "",
  group_separator = "",
  record_separator = "",
  end_of_transmission = "",
  max_key_gap_ms = 50
} = {}) {
  const separators = [
    [group_separator, "\x1d"],
    [record_separator, "\x1e"],
    [end_of_transmission, "\x04"]
  ];
  let buffer = "";
  let lastKeyTime = -Infinity;

  function reset() {
    buffer = "";
    lastKeyTime = -Infinity;
  }

  function applyBarcode(data, hasPrefix = false) {
    // A bare 1P prefix can also be the start of an ordinary part number.
    const mpn = (hasPrefix || /[\x04\x1d\x1e]/.test(data))
      ? extractMPN(data)
      : extractTmePartNumber(data);
    if (mpn === null) {
      return false;
    }
    input.value = mpn;
    updateFilter(mpn, true);
    return true;
  }

  input.addEventListener("paste", event => {
    reset();
    if (event.clipboardData && applyBarcode(event.clipboardData.getData("text/plain"))) {
      event.preventDefault();
    }
  });

  input.addEventListener("keydown", event => {
    if (event.key === "Shift" || event.key === "AltGraph") {
      return;
    }
    if (event.defaultPrevented || event.isComposing || event.repeat || event.metaKey ||
        ((event.ctrlKey || event.altKey) && !event.getModifierState("AltGraph"))) {
      reset();
      return;
    }
    if (event.timeStamp - lastKeyTime > max_key_gap_ms) {
      reset();
    }
    lastKeyTime = event.timeStamp;

    if (["Enter", "\r", "\n"].includes(event.key)) {
      let data = buffer;
      reset();
      if (!data || !data.startsWith(prefix)) {
        return;
      }
      data = data.slice(prefix.length);
      for (const [replacement, control] of separators) {
        if (replacement) {
          data = data.split(replacement).join(control);
        }
      }
      if (applyBarcode(data, Boolean(prefix))) {
        event.preventDefault();
      }
    } else if (event.key.length === 1) {
      buffer += event.key;
    } else {
      reset();
    }
  });

  input.addEventListener("blur", reset);
  input.addEventListener("pointerdown", reset);
  input.addEventListener("compositionstart", reset);
}
