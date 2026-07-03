const STORAGE_KEY = "fiberLossSiWorkNoRecordsV1";
const DRAFT_KEY = "fiberLossSiWorkNoDraftV1";

const siMaster = {
  "S01-L2": {
    name: "S01-L2",
    wavelength: 850,
    cableLoss: 5.5,
    connectorLoss: 1.0,
    type: "linear",
    note: "af = L × 5.5"
  },
  "DL-72": {
    name: "DL-72",
    wavelength: 850,
    cableLoss: 6.0,
    connectorLoss: 1.0,
    type: "linear",
    note: "af = L × 6.0"
  },
  "DLC-L2": {
    name: "DLC-L2",
    wavelength: 850,
    cableLoss: 6.0,
    connectorLoss: 1.0,
    type: "linear",
    note: "af = L × 6.0"
  },
  "CF": {
    name: "CF系(圧着)",
    wavelength: 810,
    connectorLoss: 0.75,
    type: "cf",
    note: "1 >= L > 0.1：af = (7 - 4log10(L)) × L / L <= 0.1：af = 1.1 / L > 1km：範囲外"
  }
};

let latestCalculation = null;
let editingRecordId = null;
let measurementDraft = [];
let isRestoringDraft = false;
let suppressDraftSave = false;

const $ = (id) => document.getElementById(id);

const previewLabels = {
  workNo: "工事番号",
  siteName: "現場名",
  sectionName: "区間名",
  startPanel: "始端盤名",
  endPanel: "遠端盤名",
  startLm: "始端レングスマーク",
  endLm: "遠端レングスマーク",
  cableLengthM: "ケーブル長",
  siStandard: "SI規格名",
  wavelength: "波長",
  connectorCount: "コネクタ数",
  coreCount: "芯数",
  startCalibration: "始点校正値",
  endCalibration: "終点校正値",
  memo: "区間メモ"
};

document.addEventListener("DOMContentLoaded", () => {
  initNavigation();
  initEvents();
  updateStandardView();
  generateMeasurementRows(false);
  renderHistory();
  $("masterPreview").textContent = JSON.stringify(siMaster, null, 2);
  setupInputPreviewForAllFields();
  if ($("inputPreview")) document.body.appendChild($("inputPreview"));
  bindViewportPreviewReposition();
  restoreDraftIfNeeded();
  registerServiceWorker();
});

function initNavigation() {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchScreen(btn.dataset.screen));
  });
}

function switchScreen(screenId) {
  document.querySelectorAll(".screen").forEach((screen) => screen.classList.remove("active"));
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.screen === screenId);
  });
  $(screenId).classList.add("active");
}

function initEvents() {
  ["startPanel", "endPanel"].forEach((id) => {
    $(id).addEventListener("input", () => {
      updateAutoSectionName();
      saveDraftSoon();
    });
  });

  $("workNo").addEventListener("input", () => {
    $("workNo").value = $("workNo").value.replace(/\D/g, "").slice(0, 5);
    saveDraftSoon();
    updatePreviewForActiveElement();
  });

  $("sectionName").addEventListener("input", () => {
    $("sectionName").dataset.manual = "true";
    saveDraftSoon();
  });

  $("siStandard").addEventListener("change", () => {
    updateStandardView();
    clearCalculationOnly();
    saveDraftSoon();
    updatePreviewForActiveElement();
  });

  ["startLm", "endLm", "cableLengthM", "connectorCount"].forEach((id) => {
    $(id).addEventListener("input", () => {
      clearCalculationOnly();
      saveDraftSoon();
    });
    $(id).addEventListener("change", () => {
      clearCalculationOnly();
      saveDraftSoon();
    });
  });

  ["siteName", "memo"].forEach((id) => {
    $(id).addEventListener("input", saveDraftSoon);
  });

  ["startCalibration", "endCalibration"].forEach((id) => {
    $(id).addEventListener("input", () => {
      updateSummary();
      saveDraftSoon();
      updatePreviewForActiveElement();
    });
    $(id).addEventListener("blur", () => {
      formatCalibrationInput($(id));
      updateSummary();
      saveDraftSoon();
    });
  });

  $("coreCount").addEventListener("input", () => {
    generateMeasurementRows(true);
    clearCalculationOnly();
    saveDraftSoon();
  });
  $("coreCount").addEventListener("change", () => {
    normalizeCoreCountInput();
    generateMeasurementRows(true);
    clearCalculationOnly();
    saveDraftSoon();
  });

  $("calculateBtn").addEventListener("click", handleCalculate);
  $("saveBtn").addEventListener("click", handleSave);
  $("cancelEditBtn").addEventListener("click", cancelEditMode);
  $("exportCsvBtn").addEventListener("click", exportAllCsv);
  $("clearAllBtn").addEventListener("click", clearAllRecords);
  $("downloadJsonBtn").addEventListener("click", downloadJsonBackup);
  $("importJsonBtn").addEventListener("click", () => $("importJsonFile").click());
  $("importJsonFile").addEventListener("change", importJsonBackup);

  $("closeReportBtn")?.addEventListener("click", closeReportModal);
  $("printReportBtn")?.addEventListener("click", () => window.print());

  $("calcForm").addEventListener("reset", () => {
    setTimeout(() => {
      localStorage.removeItem(DRAFT_KEY);
      resetStateAfterFormReset();
    }, 0);
  });
}

function updateAutoSectionName() {
  if ($("sectionName").dataset.manual === "true") return;
  const start = $("startPanel").value.trim();
  const end = $("endPanel").value.trim();
  $("sectionName").value = start && end ? `${start} ～ ${end}` : "";
}

function updateStandardView() {
  const standard = siMaster[$("siStandard").value];
  $("wavelength").value = `${standard.wavelength}nm`;
}

function normalizeCoreCountInput() {
  let value = Math.floor(Number($("coreCount").value || 2));
  if (!Number.isFinite(value) || value < 2) value = 2;
  if (value > 288) value = 288;
  if (value % 2 !== 0) value += 1;
  if (value > 288) value = 288;
  $("coreCount").value = value;
}

function formatWorkNo(raw) {
  const digits = String(raw || "").replace(/\D/g, "").slice(0, 5);
  return digits.length === 5 ? `K-${digits}` : "";
}

function validateWorkNo() {
  const value = $("workNo").value.trim();
  if (!/^\d{5}$/.test(value)) {
    throw new Error("工事番号はK-を除いた数字5桁で入力してください。例：26001");
  }
  return value;
}

function normalizeNumericString(value) {
  return String(value ?? "")
    .trim()
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[．｡。]/g, ".")
    .replace(/[，、]/g, "")
    .replace(/[－−ー―]/g, "-");
}

function parseNumericValue(value) {
  const normalized = normalizeNumericString(value);
  if (normalized === "") return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

function getNumber(id, label, min = null) {
  const value = parseNumericValue($(id).value);
  if (value === null) {
    throw new Error(`${label}を入力してください。`);
  }
  if (min !== null && value < min) {
    throw new Error(`${label}は${min}以上で入力してください。`);
  }
  return value;
}

function getOptionalNumber(id) {
  return parseNumericValue($(id).value);
}

function getBaseInput() {
  const workNo = validateWorkNo();
  const directLengthM = getOptionalNumber("cableLengthM");
  const startLm = getOptionalNumber("startLm");
  const endLm = getOptionalNumber("endLm");

  let lengthM;
  let lengthSource;
  let lengthSourceLabel;
  let lengthMarkM = null;

  if (directLengthM !== null) {
    if (directLengthM <= 0) {
      throw new Error("ケーブル長mは0より大きい値で入力してください。");
    }
    lengthM = directLengthM;
    lengthSource = "direct";
    lengthSourceLabel = "直接入力";

    if (startLm !== null && endLm !== null) {
      lengthMarkM = Math.abs(endLm - startLm);
    }
  } else {
    if (startLm === null || endLm === null) {
      throw new Error("ケーブル長mを直接入力するか、始端レングスマークと遠端レングスマークを入力してください。");
    }

    lengthM = Math.abs(endLm - startLm);
    lengthSource = "lm";
    lengthSourceLabel = "レングスマーク差分";
    lengthMarkM = lengthM;

    if (lengthM <= 0) {
      throw new Error("始端と遠端のレングスマークに差がありません。");
    }
  }

  const coreCount = Math.floor(getNumber("coreCount", "芯数", 2));
  if (coreCount % 2 !== 0) {
    throw new Error("SI版の芯数は2芯1組のため、2以上の偶数で入力してください。");
  }

  return {
    workNo,
    workNoDisplay: formatWorkNo(workNo),
    siteName: $("siteName").value.trim(),
    sectionName: $("sectionName").value.trim(),
    startPanel: $("startPanel").value.trim(),
    endPanel: $("endPanel").value.trim(),
    startLm,
    endLm,
    cableLengthM: directLengthM,
    lengthM,
    lengthKm: lengthM / 1000,
    lengthSource,
    lengthSourceLabel,
    lengthMarkM,
    standardKey: $("siStandard").value,
    connectorCount: Math.floor(getNumber("connectorCount", "コネクタ数", 0)),
    spliceCount: 0,
    coreCount,
    pairCount: coreCount / 2,
    startCalibration: getOptionalNumber("startCalibration"),
    endCalibration: getOptionalNumber("endCalibration"),
    memo: $("memo").value.trim()
  };
}

function truncateNumber(value, digits = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return NaN;
  const factor = 10 ** digits;
  return Math.trunc(number * factor) / factor;
}

function formatFixedTruncated(value, digits = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return truncateNumber(number, digits).toFixed(digits);
}

function truncateToOneDecimal(value) {
  return truncateNumber(value, 1);
}

function getMeasuredJudgeValue(value) {
  if (value === "" || value === null || value === undefined) return null;
  const number = parseNumericValue(value);
  if (number === null) return null;
  return truncateNumber(number, 1);
}

function calculateSi(input) {
  const standard = siMaster[input.standardKey];
  let af;

  if (standard.type === "cf") {
    if (input.lengthKm > 1) {
      throw new Error("CF系(圧着)は1kmを超えるため計算範囲外です。");
    }
    af = input.lengthKm <= 0.1 ? 1.1 : (7 - 4 * Math.log10(input.lengthKm)) * input.lengthKm;
  } else {
    af = input.lengthKm * standard.cableLoss;
  }

  const connectorLossValue = input.connectorCount * standard.connectorLoss;
  const rawStandardValue = af + connectorLossValue;
  const standardValue = truncateToOneDecimal(rawStandardValue);

  return {
    ...input,
    standardName: standard.name,
    wavelength: standard.wavelength,
    cableLoss: standard.cableLoss ?? "",
    connectorLoss: standard.connectorLoss,
    formulaType: standard.type,
    formulaNote: standard.note,
    af,
    connectorLossValue,
    rawStandardValue,
    standardValue,
    displayStandardValue: formatFixedTruncated(standardValue, 1)
  };
}

function handleCalculate() {
  try {
    // 規格値を再計算しても測定値は消さない。
    // 先に現在の測定値を必ず退避する。
    measurementDraft = mergeRows(measurementDraft, collectFormRows());

    normalizeCoreCountInput();
    formatCalibrationInput($("startCalibration"));
    formatCalibrationInput($("endCalibration"));
    latestCalculation = calculateSi(getBaseInput());
    generateMeasurementRows(true);
    renderCalculation(latestCalculation);
    updateJudgements();
    saveDraftSoon();
  } catch (error) {
    latestCalculation = null;
    renderError(error.message);
  }
}

function renderCalculation(calc) {
  $("errorBox").classList.add("hidden");
  $("errorBox").textContent = "";
  $("resultCard").classList.remove("hidden");
  $("measureCard").classList.remove("hidden");

  $("resultSummary").innerHTML = `
    <div class="result-main">
      <div>
        <div class="result-label">SI規格値</div>
        <div class="small">${escapeHtml(calc.standardName)} / ${escapeHtml(String(calc.wavelength))}nm</div>
      </div>
      <div class="result-value">${escapeHtml(calc.displayStandardValue)} dB</div>
    </div>
  `;

  const rows = [
    ["工事番号", calc.workNoDisplay],
    ["ケーブル長", `${formatNumber(calc.lengthM, 3)} m / ${formatNumber(calc.lengthKm, 6)} km`],
    ["ケーブル長入力", calc.lengthSourceLabel || "レングスマーク差分"],
    ["SI規格", calc.standardName],
    ["計算", calc.formulaNote],
    ["af", `${formatNumber(calc.af, 6)} dB`],
    ["コネクタ損失", `${calc.connectorCount}個 × ${formatNumber(calc.connectorLoss, 3)} = ${formatNumber(calc.connectorLossValue, 6)} dB`],
    ["芯数 / 測定行数", `${calc.coreCount}芯 / ${calc.pairCount}行`],
    ["校正値", `始点 ${formatCalibrationDisplay(calc.startCalibration)} / 終点 ${formatCalibrationDisplay(calc.endCalibration)}（記録用のみ）`],
    ["小数処理", "規格値は小数第1位まで切り捨て"],
    ["判定条件", "始端→遠端・遠端→始端の両方が規格値以内ならOK"]
  ];

  $("detailBreakdown").innerHTML = rows
    .map(([label, value]) => `
      <div class="breakdown-row">
        <strong>${escapeHtml(label)}</strong>
        <span>${escapeHtml(String(value))}</span>
      </div>
    `)
    .join("");
}

function renderError(message) {
  $("errorBox").classList.remove("hidden");
  $("errorBox").textContent = message;
  $("resultCard").classList.add("hidden");

  const hasRows = collectFormRows().some((row) => row.startToEnd !== "" || row.endToStart !== "" || row.lineMemo);
  if (!hasRows) {
    $("measureCard").classList.add("hidden");
  }
}

function clearCalculationOnly() {
  latestCalculation = null;
  $("resultCard").classList.add("hidden");

  // 規格条件を変更しても測定値そのものは保持する。
  measurementDraft = mergeRows(measurementDraft, collectFormRows());

  document.querySelectorAll("[data-result]").forEach((badge) => {
    badge.className = "badge pending";
    badge.textContent = "未判定";
  });

  const hasRows = measurementDraft.some((row) => row.startToEnd !== "" || row.endToStart !== "" || row.lineMemo);
  if (hasRows) $("measureCard").classList.remove("hidden");

  updateSummary();
}

function rememberCurrentRows() {
  measurementDraft = mergeRows(measurementDraft, collectFormRows());
}

function mergeRows(baseRows, updateRows) {
  const map = new Map();
  [...baseRows, ...updateRows].forEach((row) => {
    if (!row || !row.pairNo) return;
    const no = Number(row.pairNo);
    map.set(no, { ...(map.get(no) || {}), ...row });
  });
  return Array.from(map.values()).sort((a, b) => Number(a.pairNo) - Number(b.pairNo));
}

function getDraftRow(pairNo, oldRows) {
  return measurementDraft.find((row) => Number(row.pairNo) === pairNo)
    || oldRows.find((row) => Number(row.pairNo) === pairNo)
    || {};
}

function generateMeasurementRows(keepValues) {
  if (keepValues && !isRestoringDraft) {
    measurementDraft = mergeRows(measurementDraft, collectFormRows());
  } else if (!keepValues) {
    measurementDraft = [];
  }

  let coreCount = Math.floor(Number($("coreCount").value || 2));
  if (!Number.isFinite(coreCount) || coreCount < 2) coreCount = 2;
  if (coreCount > 288) coreCount = 288;

  const requestedPairCount = Math.ceil(coreCount / 2);
  const existingMaxPair = keepValues && measurementDraft.length
    ? Math.max(...measurementDraft.map((row) => Number(row.pairNo) || 0))
    : 0;
  const pairCount = keepValues ? Math.max(requestedPairCount, existingMaxPair) : requestedPairCount;
  const oldRows = keepValues ? measurementDraft : [];
  const rows = [];

  for (let i = 1; i <= pairCount; i++) {
    const old = getDraftRow(i, oldRows);
    rows.push({
      pairNo: i,
      startToEnd: old.startToEnd ?? "",
      endToStart: old.endToStart ?? "",
      lineMemo: old.lineMemo ?? ""
    });
  }

  $("measureRows").innerHTML = `
    <div class="measure-block">
      <h3>測定入力</h3>
      <div class="measure-head">
        <div>組No.</div>
        <div>始端→遠端</div>
        <div>遠端→始端</div>
        <div>規格値</div>
        <div>判定</div>
        <div>メモ</div>
      </div>
      ${rows.map(renderInputRow).join("")}
    </div>

    <div class="measure-block">
      <h3>入力結果一覧</h3>
      <div class="summary-head">
        <div>組No.</div>
        <div>始端→遠端</div>
        <div>遠端→始端</div>
        <div>規格値</div>
        <div>判定</div>
        <div>始点校正値</div>
        <div>終点校正値</div>
        <div>メモ</div>
      </div>
      ${rows.map(renderSummaryRow).join("")}
    </div>
  `;

  document.querySelectorAll(".measure-start-end,.measure-end-start").forEach((input) => {
    input.addEventListener("focus", () => showPreviewForElement(input));
    input.addEventListener("input", () => {
      updateJudgements();
      saveDraftSoon();
      updatePreviewForActiveElement();
    });
    input.addEventListener("blur", () => {
      formatMeasuredInput(input);
      updateJudgements();
      saveDraftSoon();
    });
  });

  document.querySelectorAll(".memo-input").forEach((input) => {
    input.addEventListener("focus", () => showPreviewForElement(input));
    input.addEventListener("input", () => {
      updateSummary();
      saveDraftSoon();
      updatePreviewForActiveElement();
    });
  });

  setupInputPreviewForAllFields();
  updateJudgements();
  updateSummary();
}

function renderInputRow(row) {
  return `
    <div class="measure-row" data-pair-row="${row.pairNo}">
      <div class="no">${row.pairNo}</div>
      <input class="measure-start-end" data-pair="${row.pairNo}" type="number" step="0.1" min="0" inputmode="decimal" value="${escapeHtml(row.startToEnd)}" placeholder="dB">
      <input class="measure-end-start" data-pair="${row.pairNo}" type="number" step="0.1" min="0" inputmode="decimal" value="${escapeHtml(row.endToStart)}" placeholder="dB">
      <div class="cell standard-cell" data-standard="${row.pairNo}"></div>
      <span class="badge pending" data-result="${row.pairNo}">未判定</span>
      <input class="memo-input" data-pair="${row.pairNo}" type="text" value="${escapeHtml(row.lineMemo)}" placeholder="メモ">
    </div>
  `;
}

function renderSummaryRow(row) {
  return `
    <div class="summary-row" data-summary-row="${row.pairNo}">
      <div class="no">${row.pairNo}</div>
      <div class="cell" data-summary-cell="${row.pairNo}-startToEnd"></div>
      <div class="cell" data-summary-cell="${row.pairNo}-endToStart"></div>
      <div class="cell" data-summary-cell="${row.pairNo}-standardValue"></div>
      <div class="cell" data-summary-cell="${row.pairNo}-result"></div>
      <div class="cell" data-summary-cell="${row.pairNo}-startCalibration"></div>
      <div class="cell" data-summary-cell="${row.pairNo}-endCalibration"></div>
      <div class="cell" data-summary-cell="${row.pairNo}-memo"></div>
    </div>
  `;
}

function collectFormRows() {
  return Array.from(document.querySelectorAll(".measure-row")).map((row) => {
    const pairNo = Number(row.dataset.pairRow);
    return {
      pairNo,
      startToEnd: document.querySelector(`.measure-start-end[data-pair="${pairNo}"]`)?.value || "",
      endToStart: document.querySelector(`.measure-end-start[data-pair="${pairNo}"]`)?.value || "",
      lineMemo: document.querySelector(`.memo-input[data-pair="${pairNo}"]`)?.value || ""
    };
  });
}

function updateJudgements() {
  if (latestCalculation) {
    document.querySelectorAll(".measure-row").forEach((row) => {
      const pairNo = row.dataset.pairRow;
      const startRaw = document.querySelector(`.measure-start-end[data-pair="${pairNo}"]`)?.value || "";
      const endRaw = document.querySelector(`.measure-end-start[data-pair="${pairNo}"]`)?.value || "";
      const badge = document.querySelector(`[data-result="${pairNo}"]`);

      if (!badge) return;

      badge.className = "badge pending";
      badge.textContent = "未判定";

      if (startRaw === "" || endRaw === "") return;

      const startValue = getMeasuredJudgeValue(startRaw);
      const endValue = getMeasuredJudgeValue(endRaw);
      if (startValue === null || endValue === null) return;

      if (startValue <= latestCalculation.standardValue && endValue <= latestCalculation.standardValue) {
        badge.className = "badge ok";
        badge.textContent = "OK";
      } else {
        badge.className = "badge ng";
        badge.textContent = "NG";
      }
    });
  }
  updateSummary();
}

function updateSummary() {
  const startCalibrationDisplay = formatCalibrationDisplay(getOptionalNumber("startCalibration"));
  const endCalibrationDisplay = formatCalibrationDisplay(getOptionalNumber("endCalibration"));
  const standardDisplay = latestCalculation ? `${latestCalculation.displayStandardValue} dB` : "";

  document.querySelectorAll(".summary-row").forEach((row) => {
    const pairNo = row.dataset.summaryRow;
    const startValue = formatMeasuredValue(document.querySelector(`.measure-start-end[data-pair="${pairNo}"]`)?.value);
    const endValue = formatMeasuredValue(document.querySelector(`.measure-end-start[data-pair="${pairNo}"]`)?.value);
    const result = document.querySelector(`[data-result="${pairNo}"]`)?.textContent || "";
    const memo = document.querySelector(`.memo-input[data-pair="${pairNo}"]`)?.value || "";

    setSummaryCell(pairNo, "startToEnd", startValue);
    setSummaryCell(pairNo, "endToStart", endValue);
    setSummaryCell(pairNo, "standardValue", standardDisplay);
    setSummaryCell(pairNo, "startCalibration", startCalibrationDisplay);
    setSummaryCell(pairNo, "endCalibration", endCalibrationDisplay);
    setSummaryCell(pairNo, "memo", memo);

    const standardCell = document.querySelector(`[data-standard="${pairNo}"]`);
    if (standardCell) standardCell.textContent = standardDisplay;

    const resultCell = document.querySelector(`[data-summary-cell="${pairNo}-result"]`);
    if (resultCell) {
      resultCell.classList.remove("summary-ok", "summary-ng");
      if (startValue && endValue) {
        resultCell.innerHTML = `<span class="badge ${resultClass(result)}">${escapeHtml(result)}</span>`;
        if (result === "OK") resultCell.classList.add("summary-ok");
        if (result === "NG") resultCell.classList.add("summary-ng");
      } else {
        resultCell.innerHTML = "";
      }
    }
  });
}

function setSummaryCell(pairNo, key, value) {
  const cell = document.querySelector(`[data-summary-cell="${pairNo}-${key}"]`);
  if (cell) cell.textContent = value;
}

function collectPairResults() {
  return collectFormRows().map((row) => {
    const startToEnd = getMeasuredJudgeValue(row.startToEnd);
    const endToStart = getMeasuredJudgeValue(row.endToStart);
    let result = "未判定";

    if (latestCalculation && startToEnd !== null && endToStart !== null) {
      result = startToEnd <= latestCalculation.standardValue && endToStart <= latestCalculation.standardValue ? "OK" : "NG";
    }

    return {
      pairNo: row.pairNo,
      startToEnd,
      endToStart,
      result,
      lineMemo: row.lineMemo
    };
  });
}

function handleSave() {
  if (!latestCalculation) {
    alert("先に規格値を計算してください。");
    return;
  }

  document.querySelectorAll(".measure-start-end,.measure-end-start").forEach(formatMeasuredInput);
  formatCalibrationInput($("startCalibration"));
  formatCalibrationInput($("endCalibration"));
  rememberCurrentRows();
  updateJudgements();

  const records = loadRecords();
  const now = new Date();
  const oldRecord = editingRecordId ? records.find((record) => record.id === editingRecordId) : null;

  const record = {
    id: oldRecord?.id || (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
    savedAt: oldRecord?.savedAt || now.toISOString(),
    updatedAt: editingRecordId ? now.toISOString() : "",
    ...latestCalculation,
    startCalibration: getOptionalNumber("startCalibration"),
    endCalibration: getOptionalNumber("endCalibration"),
    pairs: collectPairResults()
  };

  if (editingRecordId) {
    const index = records.findIndex((item) => item.id === editingRecordId);
    if (index >= 0) records[index] = record;
    else records.unshift(record);
    saveRecords(records);
    cancelEditMode(false);
    renderHistory();
    localStorage.removeItem(DRAFT_KEY);
    alert("履歴を更新しました。");
    return;
  }

  records.unshift(record);
  saveRecords(records);
  renderHistory();
  localStorage.removeItem(DRAFT_KEY);
  alert("履歴に保存しました。");
}

function loadRecords() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveRecords(records) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
}

function groupRecordsByWorkNo(records) {
  const groups = new Map();

  records.forEach((record) => {
    const key = record.workNoDisplay || formatWorkNo(record.workNo) || "工事番号未設定";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  });

  return groups;
}

function renderHistory() {
  const list = $("historyList");
  const records = loadRecords();

  if (records.length === 0) {
    list.innerHTML = `<p class="hint">履歴はまだありません。</p>`;
    return;
  }

  list.innerHTML = "";
  const groups = groupRecordsByWorkNo(records);

  groups.forEach((groupRecords, groupName) => {
    const groupEl = document.createElement("section");
    groupEl.className = "history-group";
    groupEl.innerHTML = `<div class="history-group-title">工事番号：${escapeHtml(groupName)}（${groupRecords.length}件）</div>`;

    groupRecords.forEach((record) => {
      const okCount = record.pairs.filter((pair) => pair.result === "OK").length;
      const ngCount = record.pairs.filter((pair) => pair.result === "NG").length;
      const pendingCount = record.pairs.filter((pair) => pair.result === "未判定").length;

      const item = document.createElement("article");
      item.className = "history-item";
      item.innerHTML = `
        <div class="history-title">${escapeHtml(record.sectionName || "区間名なし")}</div>
        <div class="history-meta">
          ${formatDateTime(record.savedAt)} / ${escapeHtml(record.standardName)} ${escapeHtml(String(record.wavelength))}nm /
          規格値 ${escapeHtml(record.displayStandardValue)}dB /
          芯数 ${escapeHtml(String(record.coreCount))} /
          校正値 ${formatCalibrationDisplay(record.startCalibration)} / ${formatCalibrationDisplay(record.endCalibration)} /
          OK ${okCount} / NG ${ngCount} / 未判定 ${pendingCount}
        </div>
        <div class="history-detail">
          ${renderHistoryDetail(record)}
        </div>
      `;

      item.querySelector(".edit-record-btn").addEventListener("click", () => startEditRecord(record.id));
      item.querySelector(".delete-record-btn").addEventListener("click", () => deleteRecord(record.id));
      item.querySelector(".export-record-csv-btn").addEventListener("click", () => exportRecordCsv(record.id));
      item.querySelector(".show-report-btn").addEventListener("click", () => showRecordReport(record.id));

      groupEl.appendChild(item);
    });

    list.appendChild(groupEl);
  });
}

function renderHistoryDetail(record) {
  const pairRows = record.pairs.map((pair) => `
    <tr>
      <td>${escapeHtml(String(pair.pairNo))}</td>
      <td>${formatMeasuredValue(pair.startToEnd)}</td>
      <td>${formatMeasuredValue(pair.endToStart)}</td>
      <td>${escapeHtml(record.displayStandardValue)} dB</td>
      <td><span class="badge ${resultClass(pair.result)}">${escapeHtml(pair.result)}</span></td>
      <td>${formatCalibrationDisplay(record.startCalibration)}</td>
      <td>${formatCalibrationDisplay(record.endCalibration)}</td>
      <td>${escapeHtml(pair.lineMemo || "")}</td>
    </tr>
  `).join("");

  return `
    <div class="detail-grid">
      <div><strong>工事番号</strong><span>${escapeHtml(record.workNoDisplay || formatWorkNo(record.workNo) || "")}</span></div>
      <div><strong>現場名</strong><span>${escapeHtml(record.siteName || "")}</span></div>
      <div><strong>SI規格</strong><span>${escapeHtml(record.standardName || "")}</span></div>
      <div><strong>始端盤名</strong><span>${escapeHtml(record.startPanel || "")}</span></div>
      <div><strong>遠端盤名</strong><span>${escapeHtml(record.endPanel || "")}</span></div>
      <div><strong>ケーブル長</strong><span>${formatNumber(record.lengthM, 3)}m / ${formatNumber(record.lengthKm, 6)}km</span></div>
      <div><strong>ケーブル長入力</strong><span>${escapeHtml(record.lengthSourceLabel || "レングスマーク差分")}</span></div>
      <div><strong>コネクタ数</strong><span>${escapeHtml(String(record.connectorCount))}</span></div>
      <div><strong>芯数 / 行数</strong><span>${escapeHtml(String(record.coreCount))}芯 / ${escapeHtml(String(record.pairCount))}行</span></div>
      <div><strong>校正値</strong><span>始点 ${formatCalibrationDisplay(record.startCalibration)} / 終点 ${formatCalibrationDisplay(record.endCalibration)}</span></div>
      <div><strong>区間メモ</strong><span>${escapeHtml(record.memo || "")}</span></div>
    </div>

    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th>組No.</th>
            <th>始端→遠端</th>
            <th>遠端→始端</th>
            <th>規格値</th>
            <th>判定</th>
            <th>始点校正値</th>
            <th>終点校正値</th>
            <th>メモ</th>
          </tr>
        </thead>
        <tbody>${pairRows}</tbody>
      </table>
    </div>

    <div class="actions">
      <button type="button" class="secondary show-report-btn">控え表示</button>
      <button type="button" class="secondary export-record-csv-btn">この履歴をCSV出力</button>
      <button type="button" class="primary edit-record-btn">この履歴を編集</button>
      <button type="button" class="danger delete-record-btn">この履歴を削除</button>
    </div>
  `;
}

function startEditRecord(id) {
  const record = loadRecords().find((item) => item.id === id);
  if (!record) return;

  editingRecordId = id;
  suppressDraftSave = true;

  $("workNo").value = record.workNo || "";
  $("siteName").value = record.siteName || "";
  $("sectionName").value = record.sectionName || "";
  $("sectionName").dataset.manual = "true";
  $("startPanel").value = record.startPanel || "";
  $("endPanel").value = record.endPanel || "";
  $("startLm").value = record.startLm ?? "";
  $("endLm").value = record.endLm ?? "";
  $("cableLengthM").value = record.cableLengthM ?? (record.lengthSource === "direct" ? record.lengthM : "");
  $("siStandard").value = record.standardKey || "S01-L2";
  updateStandardView();
  $("connectorCount").value = record.connectorCount ?? 2;
  $("coreCount").value = record.coreCount ?? 2;
  $("startCalibration").value = formatCalibrationInputValue(record.startCalibration);
  $("endCalibration").value = formatCalibrationInputValue(record.endCalibration);
  $("memo").value = record.memo || "";

  measurementDraft = (record.pairs || []).map((pair) => ({
    pairNo: pair.pairNo,
    startToEnd: formatMeasuredValue(pair.startToEnd),
    endToStart: formatMeasuredValue(pair.endToStart),
    lineMemo: pair.lineMemo || ""
  }));

  generateMeasurementRows(true);
  handleCalculate();

  $("saveBtn").textContent = "履歴を更新";
  $("cancelEditBtn").classList.remove("hidden");
  switchScreen("calcScreen");
  suppressDraftSave = false;
}

function cancelEditMode(showMessage = true) {
  editingRecordId = null;
  $("saveBtn").textContent = "履歴に保存";
  $("cancelEditBtn").classList.add("hidden");
  if (showMessage) alert("編集をキャンセルしました。");
}

function deleteRecord(id) {
  if (!confirm("この履歴を削除しますか？")) return;
  saveRecords(loadRecords().filter((record) => record.id !== id));
  renderHistory();
}

function clearAllRecords() {
  if (!confirm("全履歴を削除しますか？この操作は戻せません。")) return;
  localStorage.removeItem(STORAGE_KEY);
  renderHistory();
}

function showRecordReport(id) {
  const record = loadRecords().find((item) => item.id === id);
  if (!record) return;

  $("reportContent").innerHTML = renderReportSheet(record);
  $("reportModal").classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeReportModal() {
  $("reportModal").classList.add("hidden");
  $("reportContent").innerHTML = "";
  document.body.style.overflow = "";
}

function renderReportSheet(record) {
  const workNo = record.workNoDisplay || formatWorkNo(record.workNo) || "";
  const saved = formatDateTime(record.savedAt);
  const updated = record.updatedAt ? formatDateTime(record.updatedAt) : "";

  const pairs = (record.pairs || []).map((pair) => `
    <div class="report-measure-card">
      <div class="report-measure-head">
        <strong>組No.${escapeHtml(String(pair.pairNo))}</strong>
        <span class="badge ${resultClass(pair.result)}">${escapeHtml(pair.result || "未判定")}</span>
      </div>
      <div class="report-measure-grid">
        <div><strong>始端→遠端</strong><span>${formatMeasuredValue(pair.startToEnd)} dB</span></div>
        <div><strong>遠端→始端</strong><span>${formatMeasuredValue(pair.endToStart)} dB</span></div>
        <div><strong>規格値</strong><span>${escapeHtml(record.displayStandardValue)} dB</span></div>
        <div><strong>判定</strong><span>${escapeHtml(pair.result || "未判定")}</span></div>
        <div><strong>始点校正値</strong><span>${formatCalibrationDisplay(record.startCalibration)} dB</span></div>
        <div><strong>終点校正値</strong><span>${formatCalibrationDisplay(record.endCalibration)} dB</span></div>
        <div><strong>メモ</strong><span>${escapeHtml(pair.lineMemo || "")}</span></div>
      </div>
    </div>
  `).join("");

  return `
    <article class="report-sheet">
      <div class="report-title">
        <div>
          <h2>SI 光ケーブル測定控え</h2>
          <p class="hint">保存時点の入力結果・規格値・測定値・判定を表示しています。</p>
        </div>
        <div class="report-standard">
          <div>${escapeHtml(workNo)}</div>
          <div>規格値 ${escapeHtml(record.displayStandardValue)} dB</div>
        </div>
      </div>

      <div class="report-info-grid">
        <div class="report-info-item"><strong>保存日時</strong><span>${escapeHtml(saved)}</span></div>
        <div class="report-info-item"><strong>更新日時</strong><span>${escapeHtml(updated || "-")}</span></div>
        <div class="report-info-item"><strong>工事番号</strong><span>${escapeHtml(workNo)}</span></div>
        <div class="report-info-item"><strong>現場名</strong><span>${escapeHtml(record.siteName || "")}</span></div>
        <div class="report-info-item"><strong>区間名</strong><span>${escapeHtml(record.sectionName || "")}</span></div>
        <div class="report-info-item"><strong>始端盤名</strong><span>${escapeHtml(record.startPanel || "")}</span></div>
        <div class="report-info-item"><strong>遠端盤名</strong><span>${escapeHtml(record.endPanel || "")}</span></div>
        <div class="report-info-item"><strong>ケーブル長</strong><span>${formatNumber(record.lengthM, 3)} m / ${formatNumber(record.lengthKm, 6)} km</span></div>
        <div class="report-info-item"><strong>ケーブル長入力</strong><span>${escapeHtml(record.lengthSourceLabel || "レングスマーク差分")}</span></div>
        <div class="report-info-item"><strong>SI規格</strong><span>${escapeHtml(record.standardName || "")} / ${escapeHtml(String(record.wavelength || ""))}nm</span></div>
        <div class="report-info-item"><strong>コネクタ数</strong><span>${escapeHtml(String(record.connectorCount ?? ""))} 個</span></div>
        <div class="report-info-item"><strong>芯数 / 測定行数</strong><span>${escapeHtml(String(record.coreCount ?? ""))}芯 / ${escapeHtml(String(record.pairCount ?? ""))}行</span></div>
        <div class="report-info-item"><strong>校正値</strong><span>始点 ${formatCalibrationDisplay(record.startCalibration)} dB / 終点 ${formatCalibrationDisplay(record.endCalibration)} dB</span></div>
        <div class="report-info-item"><strong>区間メモ</strong><span>${escapeHtml(record.memo || "")}</span></div>
      </div>

      <h3>測定結果</h3>
      <div class="report-measure-list">
        ${pairs || '<p class="hint">測定結果はありません。</p>'}
      </div>
    </article>
  `;
}


function buildCsvRows(records) {
  const headers = [
    "保存日時",
    "工事番号",
    "現場名",
    "区間名",
    "始端盤名",
    "遠端盤名",
    "始端LM",
    "遠端LM",
    "ケーブル長m",
    "ケーブル長km",
    "ケーブル長入力方法",
    "レングスマーク差分m",
    "SI規格名",
    "波長",
    "コネクタ数",
    "コネクタ損失/個",
    "規格値",
    "芯数",
    "測定行数",
    "始点校正値",
    "終点校正値",
    "組No",
    "始端→遠端",
    "遠端→始端",
    "判定",
    "メモ",
    "区間メモ"
  ];

  const rows = [headers];

  records.forEach((record) => {
    record.pairs.forEach((pair) => {
      rows.push([
        formatDateTime(record.savedAt),
        record.workNoDisplay || formatWorkNo(record.workNo),
        record.siteName,
        record.sectionName,
        record.startPanel,
        record.endPanel,
        record.startLm,
        record.endLm,
        formatNumber(record.lengthM, 3),
        formatNumber(record.lengthKm, 6),
        record.lengthSourceLabel || "レングスマーク差分",
        record.lengthMarkM === null || record.lengthMarkM === undefined ? "" : formatNumber(record.lengthMarkM, 3),
        record.standardName,
        record.wavelength,
        record.connectorCount,
        record.connectorLoss,
        record.displayStandardValue,
        record.coreCount,
        record.pairCount,
        formatCalibrationDisplay(record.startCalibration),
        formatCalibrationDisplay(record.endCalibration),
        pair.pairNo,
        formatMeasuredValue(pair.startToEnd),
        formatMeasuredValue(pair.endToStart),
        pair.result,
        pair.lineMemo,
        record.memo
      ]);
    });
  });

  return rows;
}

function exportAllCsv() {
  const records = loadRecords();
  if (records.length === 0) {
    alert("出力する履歴がありません。");
    return;
  }
  downloadCsv(buildCsvRows(records), `fiber-loss-si-all-${dateStamp()}.csv`);
}

function exportRecordCsv(id) {
  const record = loadRecords().find((item) => item.id === id);
  if (!record) return;
  const name = `${record.workNoDisplay || formatWorkNo(record.workNo)}-${record.sectionName || record.standardName}`;
  downloadCsv(buildCsvRows([record]), `fiber-loss-si-${safeFileName(name)}-${dateStamp()}.csv`);
}

function downloadCsv(rows, filename) {
  const csv = rows.map((row) => row.map(csvEscape).join(",")).join("\r\n");
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function downloadJsonBackup() {
  const data = {
    app: "fiber-loss-si-workno-autosave-preview",
    exportedAt: new Date().toISOString(),
    records: loadRecords()
  };

  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `fiber-loss-si-backup-${dateStamp()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function importJsonBackup(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      const records = Array.isArray(data) ? data : data.records;
      if (!Array.isArray(records)) throw new Error("履歴データがありません。");

      if (confirm("現在の履歴にJSONの履歴を追加しますか？")) {
        saveRecords([...records, ...loadRecords()]);
        renderHistory();
        alert("JSON履歴を読み込みました。");
      }
    } catch (error) {
      alert(`JSON読込に失敗しました：${error.message}`);
    } finally {
      event.target.value = "";
    }
  };
  reader.readAsText(file);
}

function resetStateAfterFormReset() {
  latestCalculation = null;
  editingRecordId = null;
  measurementDraft = [];

  $("resultCard").classList.add("hidden");
  $("measureCard").classList.add("hidden");
  $("errorBox").classList.add("hidden");
  $("sectionName").dataset.manual = "false";
  $("saveBtn").textContent = "履歴に保存";
  $("cancelEditBtn").classList.add("hidden");

  updateStandardView();
  generateMeasurementRows(false);
}

function saveDraftSoon() {
  if (suppressDraftSave || isRestoringDraft) return;
  clearTimeout(saveDraftSoon.timer);
  saveDraftSoon.timer = setTimeout(saveDraft, 180);
}

function saveDraft() {
  if (suppressDraftSave || isRestoringDraft) return;

  rememberCurrentRows();

  const data = {
    savedAt: new Date().toISOString(),
    form: {
      workNo: $("workNo").value,
      siteName: $("siteName").value,
      sectionName: $("sectionName").value,
      sectionManual: $("sectionName").dataset.manual || "false",
      startPanel: $("startPanel").value,
      endPanel: $("endPanel").value,
      startLm: $("startLm").value,
      endLm: $("endLm").value,
      cableLengthM: $("cableLengthM").value,
      standardKey: $("siStandard").value,
      connectorCount: $("connectorCount").value,
      coreCount: $("coreCount").value,
      startCalibration: $("startCalibration").value,
      endCalibration: $("endCalibration").value,
      memo: $("memo").value
    },
    measurementRows: mergeRows(measurementDraft, collectFormRows()),
    latestCalculation
  };

  localStorage.setItem(DRAFT_KEY, JSON.stringify(data));
}

function restoreDraftIfNeeded() {
  const raw = localStorage.getItem(DRAFT_KEY);
  if (!raw) return;

  let draftData;
  try {
    draftData = JSON.parse(raw);
  } catch {
    localStorage.removeItem(DRAFT_KEY);
    return;
  }

  const savedAt = draftData.savedAt ? formatDateTime(draftData.savedAt) : "";
  const firstMessage = savedAt
    ? `途中保存された入力があります。\n保存日時：${savedAt}\n\n測定値も復元できます。\n復元しますか？`
    : "途中保存された入力があります。\n\n測定値も復元できます。\n復元しますか？";

  if (confirm(firstMessage)) {
    restoreDraft(draftData);
    return;
  }

  const warningMessage =
    "警告：途中入力を破棄しようとしています。\n\n" +
    "復元しない場合、途中保存されている測定値・校正値・工事番号・入力中の内容は削除されます。\n\n" +
    "本当に破棄しますか？";

  if (confirm(warningMessage)) {
    localStorage.removeItem(DRAFT_KEY);
    return;
  }

  // 2回目でキャンセルした場合は安全側に倒し、復元する。
  restoreDraft(draftData);
}

function restoreDraft(draftData) {
  isRestoringDraft = true;

  const form = draftData.form || {};
  $("workNo").value = form.workNo || "";
  $("siteName").value = form.siteName || "";
  $("sectionName").value = form.sectionName || "";
  $("sectionName").dataset.manual = form.sectionManual || "false";
  $("startPanel").value = form.startPanel || "";
  $("endPanel").value = form.endPanel || "";
  $("startLm").value = form.startLm || "";
  $("endLm").value = form.endLm || "";
  $("cableLengthM").value = form.cableLengthM || "";
  $("siStandard").value = form.standardKey || "S01-L2";
  updateStandardView();
  $("connectorCount").value = form.connectorCount || "2";
  $("coreCount").value = form.coreCount || "2";
  $("startCalibration").value = form.startCalibration || "";
  $("endCalibration").value = form.endCalibration || "";
  $("memo").value = form.memo || "";

  measurementDraft = Array.isArray(draftData.measurementRows)
    ? draftData.measurementRows.map((row) => ({
        pairNo: Number(row.pairNo),
        startToEnd: row.startToEnd ?? "",
        endToStart: row.endToStart ?? "",
        lineMemo: row.lineMemo ?? ""
      }))
    : [];

  // ここが重要：復元中は空のDOM行でmeasurementDraftを上書きしない。
  generateMeasurementRows(true);
  $("measureCard").classList.remove("hidden");

  try {
    latestCalculation = calculateSi(getBaseInput());
    renderCalculation(latestCalculation);
    generateMeasurementRows(true);
    updateJudgements();
  } catch {
    latestCalculation = draftData.latestCalculation || null;
    if (latestCalculation && latestCalculation.displayStandardValue) {
      renderCalculation(latestCalculation);
      generateMeasurementRows(true);
      updateJudgements();
    } else {
      $("resultCard").classList.add("hidden");
      $("measureCard").classList.remove("hidden");
      updateSummary();
    }
  }

  $("measureCard").classList.remove("hidden");
  isRestoringDraft = false;
}

function setupInputPreviewForAllFields() {
  document.querySelectorAll("input, select, textarea").forEach((el) => {
    if (el.dataset.previewReady === "true") return;
    if (el.type === "file") return;

    el.dataset.previewReady = "true";

    el.addEventListener("focus", () => showPreviewForElement(el));
    el.addEventListener("input", () => updatePreviewForActiveElement());
    el.addEventListener("change", () => updatePreviewForActiveElement());
    el.addEventListener("blur", () => {
      setTimeout(() => {
        const active = document.activeElement;
        if (!active || !["INPUT", "SELECT", "TEXTAREA"].includes(active.tagName)) {
          hideInputPreview();
        }
      }, 130);
    });
  });
}


function positionInputPreview() {
  const panel = $("inputPreview");
  if (!panel || panel.classList.contains("hidden")) return;

  // 現在見えている画面の上部にだけ出す。
  // 入力欄の位置は一切見ない。入力欄も勝手にスクロールさせない。
  const viewport = window.visualViewport;
  const viewportTop = viewport ? viewport.offsetTop : 0;
  const top = Math.max(8, Math.round(viewportTop + 8));

  panel.style.setProperty("position", "fixed", "important");
  panel.style.setProperty("top", `${top}px`, "important");
  panel.style.setProperty("left", "10px", "important");
  panel.style.setProperty("right", "10px", "important");
  panel.style.setProperty("transform", "none", "important");
  panel.style.setProperty("z-index", "2147483647", "important");
  panel.style.setProperty("display", "block", "important");
}

function bindViewportPreviewReposition() {
  const reposition = () => {
    const panel = $("inputPreview");
    if (!panel || panel.classList.contains("hidden")) return;
    positionInputPreview();
  };

  window.addEventListener("scroll", reposition, { passive: true });
  window.addEventListener("resize", reposition);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("scroll", reposition, { passive: true });
    window.visualViewport.addEventListener("resize", reposition);
  }
}

function showPreviewForElement(el) {
  updateInputPreview(el);
  const panel = $("inputPreview");
  panel.classList.remove("hidden");
  positionInputPreview();
}

function updatePreviewForActiveElement() {
  const el = document.activeElement;
  if (!el || !["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) return;
  updateInputPreview(el);
}

function hideInputPreview() {
  $("inputPreview").classList.add("hidden");
}

function updateInputPreview(el) {
  if (!el) return;

  const context = getPreviewContext(el);
  $("previewLabel").textContent = context.label;
  $("previewValue").textContent = context.value || "未入力";

  const meta = $("previewMeta");
  meta.innerHTML = "";

  if (context.meta && context.meta.length) {
    context.meta.forEach((item) => {
      const span = document.createElement("span");
      span.textContent = item.text;
      if (item.className) span.classList.add(item.className);
      meta.appendChild(span);
    });
    meta.classList.remove("hidden");
  } else {
    meta.classList.add("hidden");
  }

  $("inputPreview").classList.remove("hidden");
  positionInputPreview();
}

function getPreviewContext(el) {
  if (el.classList.contains("measure-start-end") || el.classList.contains("measure-end-start")) {
    const pairNo = el.dataset.pair || "";
    const direction = el.classList.contains("measure-start-end") ? "始端→遠端" : "遠端→始端";
    const raw = el.value;
    const number = parseNumericValue(raw);
    const value = raw !== "" && number !== null ? `${formatFixedTruncated(number, 1)} dB` : "未入力";
    const judge = getPreviewJudgement(pairNo);
    return {
      label: `組No.${pairNo}　${direction}`,
      value,
      meta: [
        { text: latestCalculation ? `規格値：${latestCalculation.displayStandardValue} dB` : "規格値：未計算" },
        { text: `判定：${judge}`, className: judge === "OK" ? "preview-ok" : judge === "NG" ? "preview-ng" : "preview-pending" }
      ]
    };
  }

  if (el.classList.contains("memo-input")) {
    const pairNo = el.dataset.pair || "";
    return {
      label: `組No.${pairNo}　メモ`,
      value: el.value || "未入力",
      meta: latestCalculation ? [{ text: `規格値：${latestCalculation.displayStandardValue} dB` }] : []
    };
  }

  const id = el.id;
  let label = previewLabels[id] || "入力値";
  let value = el.value || "";

  if (id === "workNo") {
    value = value ? formatWorkNo(value) || value : "";
  } else if (id === "startLm" || id === "endLm" || id === "cableLengthM") {
    value = value ? `${value} m` : "";
  } else if (id === "connectorCount") {
    value = value ? `${value} 個` : "";
  } else if (id === "coreCount") {
    const core = Number(value);
    const rows = Number.isFinite(core) ? Math.ceil(core / 2) : "";
    value = value ? `${value} 芯${rows ? ` / ${rows}行` : ""}` : "";
  } else if (id === "startCalibration" || id === "endCalibration") {
    const n = parseNumericValue(value);
    value = value !== "" && n !== null ? `${formatFixedTruncated(n, 1)} dB` : "";
  } else if (id === "siStandard") {
    const standard = siMaster[value];
    value = standard ? standard.name : value;
  }

  const meta = [];
  if (latestCalculation) {
    meta.push({ text: `規格値：${latestCalculation.displayStandardValue} dB` });
  }

  return { label, value, meta };
}

function getPreviewJudgement(pairNo) {
  if (!latestCalculation || !pairNo) return "未判定";
  const startRaw = document.querySelector(`.measure-start-end[data-pair="${pairNo}"]`)?.value || "";
  const endRaw = document.querySelector(`.measure-end-start[data-pair="${pairNo}"]`)?.value || "";
  if (startRaw === "" || endRaw === "") return "未判定";
  const startValue = getMeasuredJudgeValue(startRaw);
  const endValue = getMeasuredJudgeValue(endRaw);
  if (startValue === null || endValue === null) return "未判定";
  return startValue <= latestCalculation.standardValue && endValue <= latestCalculation.standardValue ? "OK" : "NG";
}

function toNullableNumber(value) {
  return parseNumericValue(value);
}

function formatMeasuredInput(input) {
  if (!input || input.value === "") return;
  const value = parseNumericValue(input.value);
  if (value !== null) input.value = formatFixedTruncated(value, 1);
}

function formatMeasuredValue(value) {
  if (value === "" || value === null || value === undefined) return "";
  return formatFixedTruncated(value, 1);
}

function formatCalibrationInput(input) {
  if (!input || input.value === "") return;
  const value = parseNumericValue(input.value);
  if (value !== null) input.value = formatFixedTruncated(value, 1);
}

function formatCalibrationInputValue(value) {
  if (value === "" || value === null || value === undefined) return "";
  return formatFixedTruncated(value, 1);
}

function formatCalibrationDisplay(value) {
  if (value === "" || value === null || value === undefined) return "";
  return formatFixedTruncated(value, 1);
}

function formatNumber(value, digits) {
  const formatted = formatFixedTruncated(value, digits);
  return formatted ? formatted.replace(/\.?0+$/, "") : "";
}

function formatDateTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const h = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${y}/${m}/${d} ${h}:${min}`;
}

function dateStamp() {
  const date = new Date();
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const h = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${y}${m}${d}-${h}${min}`;
}

function safeFileName(value) {
  return String(value || "si").replace(/[\\/:*?"<>|]/g, "_");
}

function csvEscape(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function resultClass(result) {
  return result === "OK" ? "ok" : result === "NG" ? "ng" : "pending";
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./service-worker.js").catch(() => {});
  }
}
