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

function bindBarcodeInput(input, status, filterByPartNumber, {
  prefix = "",
  group_separator = "",
  record_separator = "",
  end_of_transmission = "",
  separator_keys = {F8: "\x1d", F9: "\x1e"},
  text_suffix = ""
} = {}) {
  const separators = [
    [group_separator, "\x1d"],
    [record_separator, "\x1e"],
    [end_of_transmission, "\x04"]
  ];
  const controlCharacters = separators.map(([, control]) => control);

  function parseScan(data, hasPrefix) {
    if (hasPrefix) {
      if (!data.startsWith(prefix)) {
        return null;
      }
      data = data.slice(prefix.length);
    }
    if (text_suffix && data.endsWith(text_suffix)) {
      data = data.slice(0, -text_suffix.length);
    }
    for (const [replacement, control] of separators) {
      if (replacement) {
        data = data.split(replacement).join(control);
      }
    }

    // A bare 1P prefix can also be the start of an ordinary part number.
    return (hasPrefix || /[\x04\x1d\x1e]/.test(data))
      ? extractMPN(data)
      : extractTmePartNumber(data);
  }

  function finishScan(data, fromKeyboard) {
    const mpn = parseScan(data, fromKeyboard && Boolean(prefix));
    if (mpn === null) {
      input.value = data;
      status.textContent = "No part number found. Check the label format and scanner separators.";
      input.select();
      return false;
    }
    input.value = "";
    status.textContent = "";
    filterByPartNumber(mpn);
    return true;
  }

  input.addEventListener("paste", event => {
    const data = event.clipboardData?.getData("text/plain");
    if (data) {
      event.preventDefault();
      finishScan(data, false);
    }
  });

  input.addEventListener("input", event => {
    status.textContent = "";
    if (!event.isComposing && text_suffix && input.value.endsWith(text_suffix)) {
      finishScan(input.value, true);
    }
  });

  input.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing || event.repeat || event.metaKey ||
        ((event.ctrlKey || event.altKey) && !event.getModifierState("AltGraph"))) {
      return;
    }

    if (["Enter", "\r", "\n"].includes(event.key)) {
      if (input.value && finishScan(input.value, true)) {
        event.preventDefault();
      }
      return;
    }

    // Honeywell USB Keyboard mode sends F9 for RS and F8 for GS. Catch
    // mapped keys inside an ISO envelope or after an explicit scanner prefix.
    const directControl = controlCharacters.includes(event.key);
    const separator = directControl ? event.key : separator_keys[event.key];
    const preceding = input.value.slice(0, input.selectionStart);
    if (controlCharacters.includes(separator) &&
        (directControl || (preceding === "[)>" && separator === "\x1e") ||
         preceding.startsWith("[)>\x1e06") || (prefix && preceding.startsWith(prefix)))) {
      input.setRangeText(separator, input.selectionStart, input.selectionEnd, "end");
      event.preventDefault();
    }
  });
}
