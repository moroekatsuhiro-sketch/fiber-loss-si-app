const STORAGE_KEY = "fiberLossSiBidirectionalCalibrationRecordsV1";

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

const $ = (id) => document.getElementById(id);

document.addEventListener("DOMContentLoaded", () => {
  initNavigation();
  initEvents();
  updateStandardView();
  generateMeasurementRows(false);
  renderHistory();
  $("masterPreview").textContent = JSON.stringify(siMaster, null, 2);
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
    $(id).addEventListener("input", updateAutoSectionName);
  });

  $("sectionName").addEventListener("input", () => {
    $("sectionName").dataset.manual = "true";
  });

  $("siStandard").addEventListener("change", () => {
    updateStandardView();
    clearCalculationOnly();
  });

  ["startLm", "endLm", "connectorCount"].forEach((id) => {
    $(id).addEventListener("input", clearCalculationOnly);
    $(id).addEventListener("change", clearCalculationOnly);
  });

  ["startCalibration", "endCalibration"].forEach((id) => {
    $(id).addEventListener("input", updateSummary);
    $(id).addEventListener("blur", () => {
      formatCalibrationInput($(id));
      updateSummary();
    });
  });

  $("coreCount").addEventListener("input", () => {
    generateMeasurementRows(true);
    clearCalculationOnly();
  });
  $("coreCount").addEventListener("change", () => {
    normalizeCoreCountInput();
    generateMeasurementRows(true);
    clearCalculationOnly();
  });

  $("calculateBtn").addEventListener("click", handleCalculate);
  $("saveBtn").addEventListener("click", handleSave);
  $("cancelEditBtn").addEventListener("click", cancelEditMode);
  $("exportCsvBtn").addEventListener("click", exportAllCsv);
  $("clearAllBtn").addEventListener("click", clearAllRecords);
  $("downloadJsonBtn").addEventListener("click", downloadJsonBackup);
  $("importJsonBtn").addEventListener("click", () => $("importJsonFile").click());
  $("importJsonFile").addEventListener("change", importJsonBackup);

  $("calcForm").addEventListener("reset", () => {
    setTimeout(resetStateAfterFormReset, 0);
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

function getNumber(id, label, min = null) {
  const raw = $(id).value;
  const value = Number(raw);
  if (raw === "" || !Number.isFinite(value)) {
    throw new Error(`${label}を入力してください。`);
  }
  if (min !== null && value < min) {
    throw new Error(`${label}は${min}以上で入力してください。`);
  }
  return value;
}

function getOptionalNumber(id) {
  const raw = $(id).value;
  if (raw === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function getBaseInput() {
  const startLm = getNumber("startLm", "始端レングスマーク");
  const endLm = getNumber("endLm", "遠端レングスマーク");
  const lengthM = Math.abs(endLm - startLm);

  if (lengthM <= 0) {
    throw new Error("始端と遠端のレングスマークに差がありません。");
  }

  const coreCount = Math.floor(getNumber("coreCount", "芯数", 2));
  if (coreCount % 2 !== 0) {
    throw new Error("SI版の芯数は2芯1組のため、2以上の偶数で入力してください。");
  }

  return {
    siteName: $("siteName").value.trim(),
    sectionName: $("sectionName").value.trim(),
    startPanel: $("startPanel").value.trim(),
    endPanel: $("endPanel").value.trim(),
    startLm,
    endLm,
    lengthM,
    lengthKm: lengthM / 1000,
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

function truncateToOneDecimal(value) {
  return Math.trunc(value * 10) / 10;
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
    displayStandardValue: standardValue.toFixed(1)
  };
}

function handleCalculate() {
  try {
    normalizeCoreCountInput();
    formatCalibrationInput($("startCalibration"));
    formatCalibrationInput($("endCalibration"));
    latestCalculation = calculateSi(getBaseInput());
    generateMeasurementRows(true);
    renderCalculation(latestCalculation);
    updateJudgements();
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
    ["ケーブル長", `${formatNumber(calc.lengthM, 3)} m / ${formatNumber(calc.lengthKm, 6)} km`],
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
  $("measureCard").classList.add("hidden");
}

function clearCalculationOnly() {
  latestCalculation = null;
  $("resultCard").classList.add("hidden");
  document.querySelectorAll("[data-result]").forEach((badge) => {
    badge.className = "badge pending";
    badge.textContent = "未判定";
  });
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
  if (keepValues) rememberCurrentRows();
  else measurementDraft = [];

  let coreCount = Math.floor(Number($("coreCount").value || 2));
  if (!Number.isFinite(coreCount) || coreCount < 2) coreCount = 2;
  if (coreCount > 288) coreCount = 288;

  const pairCount = Math.ceil(coreCount / 2);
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
    input.addEventListener("input", updateJudgements);
    input.addEventListener("blur", () => {
      formatMeasuredInput(input);
      updateJudgements();
    });
  });

  document.querySelectorAll(".memo-input").forEach((input) => {
    input.addEventListener("input", updateSummary);
  });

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

      const startValue = Number(startRaw);
      const endValue = Number(endRaw);
      if (!Number.isFinite(startValue) || !Number.isFinite(endValue)) return;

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

    const standardCell = document.querySelector(`[data-standard="${pairNo}"]`);
    if (standardCell) standardCell.textContent = standardDisplay;
    setSummaryCell(pairNo, "memo", memo);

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
    const startToEnd = toNullableNumber(row.startToEnd);
    const endToStart = toNullableNumber(row.endToStart);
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
    alert("履歴を更新しました。");
    return;
  }

  records.unshift(record);
  saveRecords(records);
  renderHistory();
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

function renderHistory() {
  const list = $("historyList");
  const records = loadRecords();

  if (records.length === 0) {
    list.innerHTML = `<p class="hint">履歴はまだありません。</p>`;
    return;
  }

  list.innerHTML = "";

  records.forEach((record) => {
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

    list.appendChild(item);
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
      <div><strong>現場名</strong><span>${escapeHtml(record.siteName || "")}</span></div>
      <div><strong>SI規格</strong><span>${escapeHtml(record.standardName || "")}</span></div>
      <div><strong>始端盤名</strong><span>${escapeHtml(record.startPanel || "")}</span></div>
      <div><strong>遠端盤名</strong><span>${escapeHtml(record.endPanel || "")}</span></div>
      <div><strong>ケーブル長</strong><span>${formatNumber(record.lengthM, 3)}m / ${formatNumber(record.lengthKm, 6)}km</span></div>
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

  $("siteName").value = record.siteName || "";
  $("sectionName").value = record.sectionName || "";
  $("sectionName").dataset.manual = "true";
  $("startPanel").value = record.startPanel || "";
  $("endPanel").value = record.endPanel || "";
  $("startLm").value = record.startLm ?? "";
  $("endLm").value = record.endLm ?? "";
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

function buildCsvRows(records) {
  const headers = [
    "保存日時",
    "現場名",
    "区間名",
    "始端盤名",
    "遠端盤名",
    "始端LM",
    "遠端LM",
    "ケーブル長m",
    "ケーブル長km",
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
        record.siteName,
        record.sectionName,
        record.startPanel,
        record.endPanel,
        record.startLm,
        record.endLm,
        formatNumber(record.lengthM, 3),
        formatNumber(record.lengthKm, 6),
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
  downloadCsv(buildCsvRows([record]), `fiber-loss-si-${safeFileName(record.sectionName || record.standardName)}-${dateStamp()}.csv`);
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
    app: "fiber-loss-si-bidirectional-calibration",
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

function toNullableNumber(value) {
  if (value === "" || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function formatMeasuredInput(input) {
  if (!input || input.value === "") return;
  const value = Number(input.value);
  if (Number.isFinite(value)) input.value = value.toFixed(1);
}

function formatMeasuredValue(value) {
  if (value === "" || value === null || value === undefined) return "";
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(1) : "";
}

function formatCalibrationInput(input) {
  if (!input || input.value === "") return;
  const value = Number(input.value);
  if (Number.isFinite(value)) input.value = value.toFixed(2);
}

function formatCalibrationInputValue(value) {
  if (value === "" || value === null || value === undefined) return "";
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(2) : "";
}

function formatCalibrationDisplay(value) {
  if (value === "" || value === null || value === undefined) return "";
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(2) : "";
}

function formatNumber(value, digits) {
  return Number(value).toFixed(digits).replace(/\.?0+$/, "");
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
