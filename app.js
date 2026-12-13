const TRACKING_PAY_START = new Date(2026, 11, 1);
const INITIAL_EXISTING_SINCE = "2026-01-01";
const HISTORY_DAYS = 30;

const HISTORY_KEY = "holdingHistory30d_v2";
const CYCLES_KEY = "holdingCycles_v1";
const LOCKS_KEY = "dividendLocks_v5";

/* ==================================================
   基本工具
================================================== */

function loadJSON(key, fallback) {
    try {
        const value = localStorage.getItem(key);
        return value ? JSON.parse(value) : fallback;
    } catch (error) {
        return fallback;
    }
}

function normalizeCode(code) {
    let text = String(code ?? "")
        .trim()
        .toUpperCase();

    if (/^\d+$/.test(text)) {
        text = text.padStart(5, "0");
    }

    return text;
}

/* null / undefined / 空字串 都不能變成 0 */
function toFiniteNumberOrNull(value) {
    if (
        value === null ||
        value === undefined
    ) {
        return null;
    }

    if (
        typeof value === "string" &&
        value.trim() === ""
    ) {
        return null;
    }

    const cleaned =
        typeof value === "string"
            ? value.replace(/,/g, "").trim()
            : value;

    const number = Number(cleaned);

    return Number.isFinite(number) ? number : null;
}

/* ==================================================
   日期
================================================== */

function parseDateOnly(text) {
    if (!text) {
        return null;
    }

    const match = String(text).match(
        /^(\d{4})-(\d{2})-(\d{2})$/
    );

    if (!match) {
        return null;
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);

    const date = new Date(
        year,
        month - 1,
        day
    );

    /* 嚴格確認日期 */
    if (
        Number.isNaN(date.getTime()) ||
        date.getFullYear() !== year ||
        date.getMonth() !== month - 1 ||
        date.getDate() !== day
    ) {
        return null;
    }

    return date;
}

function startOfDay(date) {
    return new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate()
    );
}

function dateToISO(date) {
    return (
        date.getFullYear() +
        "-" +
        String(date.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(date.getDate()).padStart(2, "0")
    );
}

function formatMonth(year, month) {
    return (
        year +
        "/" +
        String(month + 1).padStart(2, "0")
    );
}

function formatMoney(amount) {
    const value = toFiniteNumberOrNull(amount);

    return (
        "NT$ " +
        Math.round(value ?? 0).toLocaleString()
    );
}

/* ==================================================
   持有週期 ID
================================================== */

function createCycleId() {
    if (
        window.crypto &&
        typeof window.crypto.randomUUID === "function"
    ) {
        return window.crypto.randomUUID();
    }

    return (
        Date.now().toString(36) +
        "-" +
        Math.random().toString(36).slice(2)
    );
}

/* ==================================================
   載入資料
================================================== */

let holdings = loadJSON(
    "holdings",
    []
);

let holdingHistory = loadJSON(
    HISTORY_KEY,
    []
);

let holdingCycles = loadJSON(
    CYCLES_KEY,
    []
);

/* 優先讀新版 */
let dividendLocks = loadJSON(
    LOCKS_KEY,
    null
);

if (!dividendLocks) {
    dividendLocks = loadJSON(
        "dividendLocks_v4",
        loadJSON(
            "dividendLocks_v3",
            loadJSON("dividendLocks", {})
        )
    );
}

let dividendData = [];

/* ==================================================
   儲存
================================================== */

function saveHoldings() {
    localStorage.setItem(
        "holdings",
        JSON.stringify(holdings)
    );
}

function saveHistory() {
    localStorage.setItem(
        HISTORY_KEY,
        JSON.stringify(holdingHistory)
    );
}

function saveCycles() {
    localStorage.setItem(
        CYCLES_KEY,
        JSON.stringify(holdingCycles)
    );
}

function saveLocks() {
    localStorage.setItem(
        LOCKS_KEY,
        JSON.stringify(dividendLocks)
    );
}

/* ==================================================
   取得目前持股／持有週期
================================================== */

function getCycle(cycleId) {
    return (
        holdingCycles.find(function(cycle) {
            return cycle.cycleId === cycleId;
        }) || null
    );
}

function getHolding(code) {
    const target = normalizeCode(code);

    return (
        holdings.find(function(stock) {
            return normalizeCode(stock.code) === target;
        }) || null
    );
}

/* ==================================================
   舊 holdings 升級
================================================== */

function migrateHoldings() {
    let changed = false;

    holdings = holdings.map(function(stock) {
        const code = normalizeCode(stock.code);
        const lots = Number(stock.lots);
        const since = stock.since || INITIAL_EXISTING_SINCE;

        let cycleId = stock.cycleId;

        if (!cycleId) {
            cycleId = createCycleId();
            changed = true;
        }

        let cycle = getCycle(cycleId);

        if (!cycle) {
            cycle = {
                cycleId: cycleId,
                code: code,
                since: since,
                initialLots: lots,
                baselineDate: since,
                baselineLots: lots,
                endedAt: null
            };

            holdingCycles.push(cycle);
            changed = true;
        }

        return {
            code: code,
            lots: lots,
            since: since,
            cycleId: cycleId
        };
    });

    if (changed) {
        saveCycles();
    }

    saveHoldings();
}

/* ==================================================
   舊 dividendLocks 升級
   新鎖定 Key：ETF代號 + 除息日
================================================== */

function migrateDividendLocks() {
    const migrated = {};

    Object.entries(dividendLocks || {}).forEach(
        function([oldKey, lock]) {
            if (!lock) {
                return;
            }

            const oldParts = String(oldKey).split("|");

            const code = normalizeCode(
                lock.code || oldParts[0]
            );

            const exDate = lock.exDate || oldParts[1];

            if (!code || !parseDateOnly(exDate)) {
                return;
            }

            const key = code + "|" + exDate;

            let dividend = toFiniteNumberOrNull(
                lock.dividend
            );

            let amount = toFiniteNumberOrNull(
                lock.amount
            );

            /* 修正舊版 null 被錯誤轉成 0 的問題 */
            if (dividend === 0 && amount === 0) {
                dividend = null;
                amount = null;
            }

            const candidate = {
                ...lock,
                code: code,
                exDate: exDate,
                dividend: dividend,
                amount: amount
            };

            const existing = migrated[key];

            if (!existing) {
                migrated[key] = candidate;
                return;
            }

            const existingAmount = toFiniteNumberOrNull(
                existing.amount
            );

            if (
                existingAmount === null &&
                amount !== null
            ) {
                migrated[key] = candidate;
            }
        }
    );

    dividendLocks = migrated;
    saveLocks();
}

/* ==================================================
   近30天持股歷史
   超過30天壓縮成 baseline
================================================== */

function pruneHoldingHistory() {
    const cutoff = startOfDay(new Date());

    cutoff.setDate(
        cutoff.getDate() - HISTORY_DAYS
    );

    const kept = [];
    let cyclesChanged = false;

    holdingHistory
        .slice()
        .sort(function(a, b) {
            return (
                parseDateOnly(a.date) -
                parseDateOnly(b.date)
            );
        })
        .forEach(function(item) {
            const date = parseDateOnly(item.date);

            if (!date) {
                return;
            }

            if (date < cutoff) {
                const cycle = getCycle(item.cycleId);

                if (cycle) {
                    const baselineDate = parseDateOnly(
                        cycle.baselineDate
                    );

                    if (
                        !baselineDate ||
                        date >= baselineDate
                    ) {
                        cycle.baselineDate = item.date;
                        cycle.baselineLots = Number(
                            item.afterLots
                        );

                        cyclesChanged = true;
                    }
                }

                return;
            }

            kept.push(item);
        });

    holdingHistory = kept;

    if (cyclesChanged) {
        saveCycles();
    }

    saveHistory();
}

/* ==================================================
   記錄張數異動
   同一天只保留最初張數 → 最終張數
================================================== */

function recordHoldingChange(
    cycleId,
    code,
    beforeLots,
    afterLots
) {
    const today = dateToISO(
        startOfDay(new Date())
    );

    const normalized = normalizeCode(code);

    const existing = holdingHistory.find(
        function(item) {
            return (
                item.cycleId === cycleId &&
                item.date === today
            );
        }
    );

    if (existing) {
        existing.afterLots = Number(afterLots);
    } else {
        holdingHistory.push({
            cycleId: cycleId,
            code: normalized,
            date: today,
            beforeLots: Number(beforeLots),
            afterLots: Number(afterLots)
        });
    }

    saveHistory();
}

/* ==================================================
   找某個除息日屬於哪一輪持有
================================================== */

function findEligibleCycle(code, exDate) {
    const normalized = normalizeCode(code);

    const eligible = holdingCycles.filter(
        function(cycle) {
            if (
                normalizeCode(cycle.code) !== normalized
            ) {
                return false;
            }

            const since = parseDateOnly(cycle.since);
            const endedAt = parseDateOnly(cycle.endedAt);

            if (!since) {
                return false;
            }

            /* 除息日當天才買，沒有此次配息權 */
            const startedBefore = since < exDate;

            /* 除息日當天賣，仍然有此次配息權 */
            const notEndedBefore =
                !endedAt || endedAt >= exDate;

            return startedBefore && notEndedBefore;
        }
    );

    if (eligible.length === 0) {
        return null;
    }

    /* 取最接近除息日的持有週期 */
    eligible.sort(function(a, b) {
        return (
            parseDateOnly(b.since) -
            parseDateOnly(a.since)
        );
    });

    return eligible[0];
}

/* ==================================================
   算除息日前真正持有張數
================================================== */

function getLotsForExDate(code, exDate) {
    const cycle = findEligibleCycle(code, exDate);

    if (!cycle) {
        return null;
    }

    const baselineDate = parseDateOnly(
        cycle.baselineDate
    );

    /* baseline 在除息日或更晚，無法安全還原 */
    if (baselineDate && baselineDate >= exDate) {
        return null;
    }

    let lots = Number(
        cycle.baselineLots ?? cycle.initialLots
    );

    const events = holdingHistory
        .filter(function(item) {
            if (item.cycleId !== cycle.cycleId) {
                return false;
            }

            const date = parseDateOnly(item.date);

            if (!date) {
                return false;
            }

            if (baselineDate && date <= baselineDate) {
                return false;
            }

            /* 只使用除息日前的異動 */
            return date < exDate;
        })
        .sort(function(a, b) {
            return (
                parseDateOnly(a.date) -
                parseDateOnly(b.date)
            );
        });

    events.forEach(function(item) {
        lots = Number(item.afterLots);
    });

    return Number.isFinite(lots) ? lots : null;
}

/* ==================================================
   股息鎖定 Key
   只使用 ETF + 除息日
================================================== */

function makeLockKey(row) {
    return (
        normalizeCode(row["ETF代號"]) +
        "|" +
        (row["除息交易日"] || "")
    );
}

/* ==================================================
   到除息日就鎖定張數
================================================== */

function ensureDividendLocks() {
    const today = startOfDay(new Date());
    let changed = false;

    dividendData.forEach(function(row) {
        const payDate = parseDateOnly(
            row["發放日期"]
        );

        const exDate = parseDateOnly(
            row["除息交易日"]
        );

        if (!payDate || !exDate) {
            return;
        }

        /* 從 2026/12/01 發放開始建立帳本 */
        if (payDate < TRACKING_PAY_START) {
            return;
        }

        /* 還沒到除息日，不能鎖定 */
        if (exDate > today) {
            return;
        }

        const key = makeLockKey(row);

        const officialDividend = toFiniteNumberOrNull(
            row["配息"]
        );

        let lock = dividendLocks[key];

        /* 官方修改發放日，只更新原本資料 */
        if (
            lock &&
            lock.payDate !== row["發放日期"]
        ) {
            lock.payDate = row["發放日期"];
            changed = true;
        }

        /* 第一次遇到這次除息，先鎖張數 */
        if (!lock) {
            const cycle = findEligibleCycle(
                row["ETF代號"],
                exDate
            );

            if (!cycle) {
                return;
            }

            const lots = getLotsForExDate(
                row["ETF代號"],
                exDate
            );

            if (
                !Number.isFinite(lots) ||
                lots <= 0
            ) {
                return;
            }

            lock = {
                code: normalizeCode(row["ETF代號"]),
                cycleId: cycle.cycleId,
                exDate: row["除息交易日"],
                payDate: row["發放日期"],
                lots: lots,
                dividend: null,
                amount: null,
                lockedAt: dateToISO(today)
            };

            dividendLocks[key] = lock;
            changed = true;
        }

        /* 使用已鎖定張數計算正式股息 */
        if (officialDividend !== null) {
            const newAmount =
                officialDividend *
                Number(lock.lots) *
                1000;

            if (
                lock.dividend !== officialDividend ||
                lock.amount !== newAmount
            ) {
                lock.dividend = officialDividend;
                lock.amount = newAmount;
                changed = true;
            }
        }
    });

    if (changed) {
        saveLocks();
    }
}

/* ==================================================
   顯示目前持股
================================================== */

function renderHoldings() {
    const list = document.getElementById("holdingsList");

    if (!list) {
        return;
    }

    list.innerHTML = "";

    if (holdings.length === 0) {
        list.innerHTML = "<p>目前沒有持股</p>";
        return;
    }

    holdings.forEach(function(stock, index) {
        const item = document.createElement("div");

        item.className = "stock-item";

        item.innerHTML = `
            <div>
                <strong>${stock.code}</strong>
                <p>${stock.lots} 張</p>
            </div>

            <div class="stock-actions">
                <button
                    type="button"
                    data-action="decrease"
                    data-index="${index}"
                >
                    −
                </button>

                <button
                    type="button"
                    data-action="increase"
                    data-index="${index}"
                >
                    ＋
                </button>

                <button
                    type="button"
                    data-action="delete"
                    data-index="${index}"
                >
                    刪除
                </button>
            </div>
        `;

        list.appendChild(item);
    });
}

/* ==================================================
   新增 ETF
================================================== */

function addStock() {
    const rawCode = prompt("請輸入 ETF 代號");

    if (rawCode === null) {
        return;
    }

    const code = normalizeCode(rawCode);

    if (!code) {
        alert("請輸入 ETF 代號");
        return;
    }

    if (getHolding(code)) {
        alert("這檔 ETF 已經存在");
        return;
    }

    const rawLots = prompt("請輸入持有張數");

    if (rawLots === null) {
        return;
    }

    const lots = Number(rawLots);

    if (
        !Number.isFinite(lots) ||
        lots <= 0
    ) {
        alert("張數輸入錯誤");
        return;
    }

    /* 如果曾經持有，這次視為重新買入 */
    const hasOldCycle = holdingCycles.some(
        function(cycle) {
            return normalizeCode(cycle.code) === code;
        }
    );

    let originalHolding = false;

    if (hasOldCycle) {
        alert(
            "這檔 ETF 曾有舊持有紀錄。\n" +
            "這次將視為重新買入，從今天開始計算。"
        );
    } else {
        originalHolding = confirm(
            "這檔 ETF 是原本就持有的嗎？\n\n" +
            "確定 = 原本就持有\n" +
            "取消 = 今天才買入"
        );
    }

    const today = dateToISO(
        startOfDay(new Date())
    );

    const since =
        originalHolding && !hasOldCycle
            ? INITIAL_EXISTING_SINCE
            : today;

    const cycleId = createCycleId();

    holdings.push({
        code: code,
        lots: lots,
        since: since,
        cycleId: cycleId
    });

    holdingCycles.push({
        cycleId: cycleId,
        code: code,
        since: since,
        initialLots: lots,
        baselineDate: since,
        baselineLots: lots,
        endedAt: null
    });

    saveHoldings();
    saveCycles();

    ensureDividendLocks();

    renderHoldings();
    calculateDashboard();
}

/* ==================================================
   ＋1 張
================================================== */

function increaseStock(index) {
    ensureDividendLocks();

    const stock = holdings[index];

    const before = Number(stock.lots);
    const after = before + 1;

    stock.lots = after;

    recordHoldingChange(
        stock.cycleId,
        stock.code,
        before,
        after
    );

    saveHoldings();

    renderHoldings();
    calculateDashboard();
}

/* ==================================================
   −1 張
================================================== */

function decreaseStock(index) {
    ensureDividendLocks();

    const stock = holdings[index];

    const before = Number(stock.lots);

    if (before <= 1) {
        alert("張數不能低於 1 張");
        return;
    }

    const after = before - 1;

    stock.lots = after;

    recordHoldingChange(
        stock.cycleId,
        stock.code,
        before,
        after
    );

    saveHoldings();

    renderHoldings();
    calculateDashboard();
}

/* ==================================================
   刪除 ETF
   刪除視為這一輪持有結束
================================================== */

function deleteStock(index) {
    ensureDividendLocks();

    const stock = holdings[index];

    const answer = confirm(
        `確定要刪除 ${stock.code} 嗎？`
    );

    if (!answer) {
        return;
    }

    recordHoldingChange(
        stock.cycleId,
        stock.code,
        Number(stock.lots),
        0
    );

    const cycle = getCycle(stock.cycleId);

    if (cycle) {
        cycle.endedAt = dateToISO(
            startOfDay(new Date())
        );
    }

    holdings.splice(index, 1);

    saveCycles();
    saveHoldings();

    renderHoldings();
    calculateDashboard();
}

/* ==================================================
   持股按鈕事件
================================================== */

function handleHoldingClick(event) {
    const button = event.target.closest(
        "button[data-action]"
    );

    if (!button) {
        return;
    }

    const index = Number(button.dataset.index);
    const action = button.dataset.action;

    if (action === "increase") {
        increaseStock(index);
    }

    if (action === "decrease") {
        decreaseStock(index);
    }

    if (action === "delete") {
        deleteStock(index);
    }
}

/* ==================================================
   讀取 dividends.json
================================================== */

async function loadDividendData() {
    try {
        const response = await fetch(
            "data/dividends.json",
            {
                cache: "no-store"
            }
        );

        if (!response.ok) {
            throw new Error("找不到配息資料");
        }

        dividendData = await response.json();

        /* 順序非常重要：
           1. 先鎖股息
           2. 再清理30天歷史
           3. 再計算畫面
        */

        ensureDividendLocks();
        pruneHoldingHistory();
        calculateDashboard();

    } catch (error) {
        console.error(error);

        const detail = document.getElementById(
            "currentMonthDetail"
        );

        if (detail) {
            detail.innerHTML =
                "<p>配息資料載入失敗</p>";
        }
    }
}

/* ==================================================
   取得已鎖定資料
================================================== */

function getLockedRow(row) {
    return (
        dividendLocks[makeLockKey(row)] || null
    );
}

/* ==================================================
   尚未除息的 ETF 是否目前真的持有
================================================== */

function getCurrentHoldingForFutureExDate(row) {
    const holding = getHolding(row["ETF代號"]);

    const exDate = parseDateOnly(
        row["除息交易日"]
    );

    if (!holding || !exDate) {
        return null;
    }

    const since = parseDateOnly(holding.since);

    /* 除息日當天才買，沒有此次配息權 */
    if (!since || since >= exDate) {
        return null;
    }

    return holding;
}

/* ==================================================
   下個月預計收入
================================================== */

function getExpectedAmount(row) {
    const lock = getLockedRow(row);

    /* ① 已鎖定：
       不管現在是否還持有，
       都必須列入。
    */
    if (lock) {
        const lockedAmount = toFiniteNumberOrNull(lock.amount);

        if (lockedAmount !== null) {
            return {
                amount: lockedAmount,
                type: "locked"
            };
        }

        return {
            amount: null,
            type: "pendingLocked"
        };
    }

    const exDate = parseDateOnly(row["除息交易日"]);

    if (!exDate) {
        return null;
    }

    /* ② 沒有鎖定資料：
       必須先確認「目前真的持有」
       而且不是除息日之後才買進。
    */
    const holding = getCurrentHoldingForFutureExDate(row);

    if (!holding) {
        /* 以前持有過但現在賣掉，
           或除息後才買進，
           都跟這次股息無關。
        */
        return null;
    }

    const today = startOfDay(new Date());

    /* ③ 目前仍持有，
       且除息日已經過，
       但沒有成功建立 lock。
       才真正叫「待確認」。
    */
    if (exDate <= today) {
        return {
            amount: null,
            type: "unresolved"
        };
    }

    /* ④ 尚未除息：
       用目前持股張數做預估。
    */
    const dividend = toFiniteNumberOrNull(row["配息"]);

    if (dividend === null) {
        return {
            amount: null,
            type: "pendingEstimated"
        };
    }

    return {
        amount: dividend * Number(holding.lots) * 1000,
        type: "estimated"
    };
}

/* ==================================================
   更新文字
================================================== */

function setText(ids, text) {
    for (const id of ids) {
        const element = document.getElementById(id);

        if (element) {
            element.textContent = text;
            return;
        }
    }
}

/* ==================================================
   首頁核心計算
================================================== */

function calculateDashboard() {
    if (dividendData.length === 0) {
        return;
    }

    ensureDividendLocks();

    const today = startOfDay(new Date());
    const currentYear = today.getFullYear();
    const currentMonth = today.getMonth();

    const nextDate = new Date(
        currentYear,
        currentMonth + 1,
        1
    );

    const nextYear = nextDate.getFullYear();
    const nextMonth = nextDate.getMonth();

    const allLocks = Object.values(dividendLocks);

    /* ==================================================
       本月 / 今年
    ================================================== */

    let currentConfirmed = 0;
    let annualConfirmed = 0;
    let annualPendingLocked = 0;

    const currentDetails = [];

    allLocks.forEach(function(lock) {
        const payDate = parseDateOnly(lock.payDate);

        if (!payDate) {
            return;
        }

        const amount = toFiniteNumberOrNull(lock.amount);
        const hasAmount = amount !== null;

        if (payDate.getFullYear() === currentYear) {
            if (hasAmount) {
                annualConfirmed += amount;
            } else {
                annualPendingLocked += 1;
            }
        }

        if (
            payDate.getFullYear() === currentYear &&
            payDate.getMonth() === currentMonth &&
            hasAmount
        ) {
            currentConfirmed += amount;
            currentDetails.push(lock);
        }
    });

    /* ==================================================
       下個月
    ================================================== */

    let nextExpected = 0;

    let nextLockedCount = 0;
    let nextEstimatedCount = 0;
    let nextPendingCount = 0;
    let nextUnresolvedCount = 0;

    const nextDetails = [];

    dividendData.forEach(function(row) {
        const payDate = parseDateOnly(row["發放日期"]);

        if (!payDate) {
            return;
        }

        if (payDate < TRACKING_PAY_START) {
            return;
        }

        if (
            payDate.getFullYear() !== nextYear ||
            payDate.getMonth() !== nextMonth
        ) {
            return;
        }

        const result = getExpectedAmount(row);

        if (!result) {
            return;
        }

        const lock = getLockedRow(row);
        const holding = getHolding(row["ETF代號"]);

        /* 把這一筆明細存起來 */
        nextDetails.push({
            code: normalizeCode(row["ETF代號"]),
            exDate: row["除息交易日"],
            payDate: row["發放日期"],
            dividend: toFiniteNumberOrNull(row["配息"]),

            lots: lock
                ? Number(lock.lots)
                : holding
                    ? Number(holding.lots)
                    : null,

            amount: result.amount,
            type: result.type
        });

        if (
            result.type === "locked" ||
            result.type === "estimated"
        ) {
            nextExpected += Number(result.amount) || 0;
        }

        if (result.type === "locked") {
            nextLockedCount += 1;
        }

        if (result.type === "estimated") {
            nextEstimatedCount += 1;
        }

        if (
            result.type === "pendingLocked" ||
            result.type === "pendingEstimated"
        ) {
            nextPendingCount += 1;
        }

        if (result.type === "unresolved") {
            nextUnresolvedCount += 1;
        }
    });

    /* ==================================================
       三張卡片
    ================================================== */

    setText(
        [
            "currentConfirmedAmount",
            "currentMonthAmount"
        ],
        formatMoney(currentConfirmed)
    );

    setText(
        ["nextMonthAmount"],
        formatMoney(nextExpected)
    );

    setText(
        ["annualDividendAmount"],
        formatMoney(annualConfirmed)
    );

    setText(
        ["nextMonthLabel"],
        formatMonth(nextYear, nextMonth) + " 預計收入"
    );

    /* ==================================================
       下個月備註
    ================================================== */

    const nextNotes = [];

    if (nextLockedCount > 0) {
        nextNotes.push(`${nextLockedCount} 筆已鎖定`);
    }

    if (nextEstimatedCount > 0) {
        nextNotes.push(`${nextEstimatedCount} 筆未除息預估`);
    }

    if (nextPendingCount > 0) {
        nextNotes.push(`${nextPendingCount} 筆尚未公告`);
    }

    if (nextUnresolvedCount > 0) {
        nextNotes.push(`${nextUnresolvedCount} 筆待確認`);
    }

    setText(
        ["nextMonthNote"],
        nextNotes.length > 0
            ? nextNotes.join("｜")
            : "目前沒有已公告資料"
    );

    /* ==================================================
       今年股息備註
    ================================================== */

    setText(
        ["annualNote"],
        currentYear +
            " 年｜只計已到除息日的確定股息" +
            (
                annualPendingLocked > 0
                    ? `｜${annualPendingLocked} 筆已除息待公告`
                    : ""
            )
    );

    /* ==================================================
       更新畫面
    ================================================== */

    renderRollingCashflow(today);

    renderNextMonthDetails(nextDetails);

    renderCurrentDetails(currentDetails);
}

/* ==================================================
   下個月明細
================================================== */
function renderNextMonthDetails(details) {
    const note = document.getElementById("nextMonthNote");

    if (!note) {
        return;
    }

    let container = document.getElementById("nextMonthDetail");

    if (!container) {
        container = document.createElement("div");
        container.id = "nextMonthDetail";
        container.style.marginTop = "12px";

        note.insertAdjacentElement("afterend", container);
    }

    container.innerHTML = "";

    if (details.length === 0) {
        return;
    }

    /* ==================================================
       狀態名稱
    ================================================== */

    const statusNames = {
        locked: "🔒 已鎖定",
        estimated: "📊 未除息預估",
        pendingLocked: "⏳ 已除息待公告",
        pendingEstimated: "⏳ 尚未公告",
        unresolved: "⚠️ 待確認"
    };

    /* ==================================================
       逐筆顯示下個月配息明細
    ================================================== */

    details.forEach(function(item) {
        const div = document.createElement("div");

        div.style.padding = "10px 0";
        div.style.borderTop = "1px solid #eeeeee";

        const lotsText = item.lots === null
            ? "—"
            : item.lots + " 張";

        const dividendText = item.dividend === null
            ? "尚未公告"
            : item.dividend + " 元";

        const amountText = item.amount === null
            ? "—"
            : formatMoney(item.amount);

        div.innerHTML = `
            <strong>
                ${item.code}
            </strong>

            <div>
                ${statusNames[item.type] || item.type}
            </div>

            <small>
                持股：${lotsText}
                <br>
                除息日：${item.exDate}
                <br>
                發放日：${item.payDate}
                <br>
                每股配息：${dividendText}
                <br>
                預計收入：${amountText}
            </small>
        `;

        container.appendChild(div);
    });
}

/* ==================================================
   近12個月確定現金流
================================================== */

function renderRollingCashflow(today) {
    const container = document.getElementById(
        "monthlyCashflow"
    );

    if (!container) {
        return;
    }

    container.innerHTML = "";

    const locks = Object.values(dividendLocks);

    for (let i = 0; i < 12; i++) {
        const date = new Date(
            today.getFullYear(),
            today.getMonth() - i,
            1
        );

        const year = date.getFullYear();
        const month = date.getMonth();

        const monthStart = new Date(
            year,
            month,
            1
        );

        const beforeTracking =
            monthStart < TRACKING_PAY_START;

        let total = 0;
        let pending = 0;

        locks.forEach(function(lock) {
            const payDate = parseDateOnly(
                lock.payDate
            );

            if (
                !payDate ||
                payDate.getFullYear() !== year ||
                payDate.getMonth() !== month
            ) {
                return;
            }

            const amount = toFiniteNumberOrNull(
                lock.amount
            );

            if (amount !== null) {
                total += amount;
            } else {
                pending += 1;
            }
        });

        /* 固定比例：
           2,000 元 = 2%
           100,000 元 = 100%
        */

        const percentage =
            Math.min(total, 100000) /
            100000 *
            100;

        const row = document.createElement("div");

        row.className = "month-row";

        row.innerHTML = `
            <div class="month-info">
                <span>
                    ${formatMonth(year, month)}
                </span>

                <strong>
                    ${
                        beforeTracking
                            ? "—"
                            : formatMoney(total)
                    }
                </strong>
            </div>

            <div class="month-bar-background">
                <div
                    class="month-bar"
                    style="
                        width: ${
                            beforeTracking
                                ? 0
                                : percentage
                        }%;
                    "
                ></div>
            </div>

            ${
                beforeTracking
                    ? '<small class="month-note">尚未開始記錄</small>'
                    : pending > 0
                        ? `<small class="month-note">${pending} 筆已除息待公告</small>`
                        : ""
            }
        `;

        container.appendChild(row);
    }
}

/* ==================================================
   本月確定收入明細
================================================== */

function renderCurrentDetails(details) {
    const container =
        document.getElementById("currentMonthDetail") ||
        document.getElementById("dividendList");

    if (!container) {
        return;
    }

    container.innerHTML = "";

    if (details.length === 0) {
        container.innerHTML =
            "<p>本月目前沒有已確定收入</p>";

        return;
    }

    details.sort(function(a, b) {
        return (
            parseDateOnly(a.payDate) -
            parseDateOnly(b.payDate)
        );
    });

    details.forEach(function(item) {
        const div = document.createElement("div");

        div.className = "dividend-item";

        div.innerHTML = `
            <strong>
                ${item.code}
            </strong>

            <p>
                除息日：${item.exDate}

                <br>

                鎖定張數：${item.lots} 張

                <br>

                發放日：${item.payDate}

                <br>

                每股配息：
                ${
                    item.dividend === null
                        ? "尚未公告"
                        : item.dividend + " 元"
                }

                <br>

                確定收入：
                ${
                    item.amount === null
                        ? "尚未公告"
                        : formatMoney(item.amount)
                }
            </p>
        `;

        container.appendChild(div);
    });
}

/* ==================================================
   啟動
================================================== */

migrateHoldings();
migrateDividendLocks();

document.addEventListener(
    "DOMContentLoaded",
    function() {
        const holdingsList = document.getElementById(
            "holdingsList"
        );

        const addStockButton = document.getElementById(
            "addStockButton"
        );

        if (addStockButton) {
            /* 避免舊 HTML onclick 重複執行 */
            addStockButton.removeAttribute("onclick");

            addStockButton.addEventListener(
                "click",
                addStock
            );
        }

        if (holdingsList) {
            holdingsList.addEventListener(
                "click",
                handleHoldingClick
            );
        }

        renderHoldings();
        loadDividendData();

        if ("serviceWorker" in navigator) {
            navigator.serviceWorker
                .register("./service-worker.js")
                .catch(function(error) {
                    console.log(
                        "Service Worker 啟用失敗",
                        error
                    );
                });
        }
    }
);
