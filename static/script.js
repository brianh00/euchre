// Euchre drag-and-drop hand picker UI

const SUITS = ["Spades", "Hearts", "Diamonds", "Clubs"];
const RANKS = ["A", "K", "Q", "J", "10", "9"];
const suitEntities = {"Hearts":"&hearts;","Diamonds":"&diams;","Clubs":"&clubs;","Spades":"&spades;"};
const suitClass = {"Hearts":"hearts","Diamonds":"diamonds","Clubs":"clubs","Spades":"spades"};
const SEAT_LABELS = ["Seat 1", "Seat 2", "Seat 3", "Dealer"];
const TEAM_COLORS = {0: "#ff6b6b", 1: "#4dabf7"};
const TEAM_NAMES = {0: "Red Team", 1: "Blue Team"};
const SEAT_TO_TEAM = {0: 0, 1: 1, 2: 0, 3: 1};

let hands = [[], [], [], []]; // 4 seats
let locked = [false, false, false, false];
let lockedCards = new Set(); // Set of card strings that are individually locked
let analysisSeat = 0; // Which seat to analyze (0-3), but Seat 1 (0) always leads
let ledCard = null; // Card selected to be led first by Seat 1

function makeDeck() {
    return SUITS.flatMap(suit => RANKS.map(rank => `${rank} of ${suit}`));
}

async function evaluateLeads() {
    const combDiv = document.getElementById('combinations-area');
    combDiv.innerHTML = '<b>Evaluating leads...</b>';
    const iterations = parseInt(document.getElementById('iterations-input').value) || 500;
    const trump = document.getElementById('trump-select').value;
    if (!trump) {
        combDiv.innerHTML = '<b>Please select a trump suit before evaluating leads.</b>';
        return;
    }
    const alone = document.getElementById('alone-checkbox').checked;
    if (!hands[0] || hands[0].length === 0) {
        combDiv.innerHTML = '<b>No cards in Seat 1 to evaluate.</b>';
        return;
    }

    const seat0Cards = hands[0].slice();
    const results = [];

    // Disable controls while running
    const evalBtn = document.getElementById('evaluate-btn');
    const simBtn = document.getElementById('simulate-btn');
    evalBtn.disabled = true; simBtn.disabled = true;

    for (let i = 0; i < seat0Cards.length; i++) {
        const card = seat0Cards[i];
        combDiv.innerHTML = `<b>Evaluating lead ${i+1}/${seat0Cards.length}: ${card}...</b>`;
        const manual_plays = {"0": {"0": card}};
        try {
            const resp = await fetch('/simulate', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    hands: hands,
                    locked: locked,
                    locked_cards: Array.from(lockedCards),
                    trump: trump,
                    alone: alone,
                    analysis_seat: analysisSeat,
                    manual_plays: manual_plays,
                    iterations: iterations,
                    export_iterations: true
                })
            });
            const data = await resp.json();
            const r = data.results[0];
            r.lead = card;
            results.push(r);
        } catch (err) {
            results.push({lead: card, error: err.message});
        }
        // small pause so UI updates
        await new Promise(res => setTimeout(res, 50));
    }

    // Re-enable controls
    evalBtn.disabled = false; simBtn.disabled = false;

    displayCombinations(results);
}

function displayCombinations(results) {
    const combDiv = document.getElementById('combinations-area');
    if (!results || results.length === 0) {
        combDiv.innerHTML = '<b>No results</b>';
        return;
    }
    // Determine best by EV (analysis team wants max EV)
    let best = null;
    for (const r of results) {
        if (r.error) continue;
        if (!best || r.ev > best.ev) best = r;
    }

    const hasIterationRows = results.some(r => r.iteration_rows && r.iteration_rows.length > 0);
    let html = '<div style="display:flex;flex-direction:column;gap:8px;">';
    if (hasIterationRows) {
        html += '<div style="text-align:right;margin-bottom:6px;"><button id="export-csv-btn">Export CSV (all iterations)</button></div>';
    }
    for (const r of results) {
        if (r.error) {
            html += `<div style="padding:8px;border:1px solid #ccc;border-radius:6px;background:#fff7f7;color:#900;">Lead: <b>${r.lead}</b> — Error: ${r.error}</div>`;
            continue;
        }
        const isBest = best && r.lead === best.lead;
        html += `<div style="padding:8px;border:2px solid ${isBest ? '#2a7b2f' : '#ddd'};border-radius:6px;background:${isBest ? '#eaffea' : '#fff'};display:flex;justify-content:space-between;align-items:center;">
            <div>
                <b>Lead:</b> ${r.lead} — <b>EV:</b> ${r.ev} <small>(${r.success_rate}% success, ${r.euchred_rate}% euchred)</small><br/>
                <small>Avg Tricks — Red: ${r.avg_team0_tricks}, Blue: ${r.avg_team1_tricks}</small>
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end;">
                ${isBest ? '<button id="apply-best-btn">Use Best Lead</button>' : ''}
                <button class="show-sample-btn" data-lead="${r.lead}">Show Sample Logs</button>
            </div>
        </div>`;
    }
    html += '</div>';
    combDiv.innerHTML = html;

    // Wire up apply and show sample buttons
    const applyBtn = document.getElementById('apply-best-btn');
    if (applyBtn && best) {
        applyBtn.onclick = () => {
            ledCard = best.lead;
            renderHandPicker();
            combDiv.scrollIntoView({behavior: 'smooth'});
        };
    }
    document.querySelectorAll('.show-sample-btn').forEach(btn => {
        btn.onclick = (e) => {
            const lead = e.currentTarget.getAttribute('data-lead');
            const entry = results.find(x => x.lead === lead);
            if (!entry) return;
            const win = window.open('', '_blank');
            win.document.write('<pre>' + (entry.details ? entry.details.join('\n\n') : 'No details') + '</pre>');
        };
    });

    // Export CSV handler
    const exportBtn = document.getElementById('export-csv-btn');
    if (exportBtn) {
        exportBtn.onclick = () => {
            // Build CSV rows from iteration_rows with full hand logs
            const rows = [];
            // header
            rows.push(['Trump','Lead Card','Iteration','Team0 Points','Team1 Points','Hand Log'].join(','));
            for (const r of results) {
                if (!r.iteration_rows || r.iteration_rows.length === 0) continue;
                for (const it of r.iteration_rows) {
                    // Format log_lines array into a single readable text block
                    const logText = (it.log_lines || []).join('\n');
                    // Escape quotes and newlines for CSV
                    const escapedLog = '"' + logText.replace(/"/g, '""').replace(/\n/g, ' ') + '"';
                    const line = [
                        JSON.stringify(r.trump),
                        JSON.stringify(r.lead),
                        it.iteration,
                        it.team0_pts,
                        it.team1_pts,
                        escapedLog
                    ].join(',');
                    rows.push(line);
                }
            }
            const csv = rows.join('\n');
            const blob = new Blob([csv], {type: 'text/csv;charset=utf-8;'});
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `lead_evaluation_${Date.now()}.csv`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
        };
    }
}

function cardHTML(card, seatIdx) {
    if (!card) return '';
    const [rank, suit] = card.split(' of ');
    const entity = suitEntities[suit] || '';
    const cls = suitClass[suit] || '';
    const isLocked = locked[seatIdx] || lockedCards.has(card);
    const isLedCard = seatIdx === 0 && card === ledCard ? ' led-card' : '';
    return `<span class="card${isLocked ? ' locked' : ''}${isLedCard}" draggable="${!isLocked}" data-card="${card}" data-seat="${seatIdx}">
        ${rank}<span class="suit ${cls}">${entity}</span>
    </span>`;
}

function suitSortKey(card) {
    // Clubs=0, Diamonds=1, Spades=2, Hearts=3; rank: A=0, K=1, ... 9=5
    const suitOrder = {"Clubs":0, "Diamonds":1, "Spades":2, "Hearts":3};
    const rankOrder = {"A":0, "K":1, "Q":2, "J":3, "10":4, "9":5};
    const [rank, suit] = card.split(' of ');
    return suitOrder[suit]*10 + rankOrder[rank];
}

function renderHandPicker() {
    const picker = document.getElementById('hand-picker');
    let html = '<div style="display:flex; flex-direction:column; gap:18px;">';
    for (let i = 0; i < 4; i++) {
        const team = SEAT_TO_TEAM[i];
        const teamColor = TEAM_COLORS[team];
        const seatName = `${SEAT_LABELS[i]} (${TEAM_NAMES[team]})`;
        const borderStyle = analysisSeat === i ? `3px solid ${teamColor}` : `1px solid #ddd`;
        html += `<div class="hand-row" data-seat="${i}" style="display:flex;align-items:center;gap:18px;border:${borderStyle};border-radius:8px;padding:8px;background:rgba(${team===0?'255,107,107':'77,171,247'},0.08);">`
            + `<div style="width:120px;text-align:right;"><b style="color:${teamColor};">${seatName}</b></div>`
            + `<button class="lock-btn" data-seat="${i}" style="background:${teamColor};color:white;padding:6px 10px;border:none;border-radius:4px;cursor:pointer;">${locked[i] ? '🔒' : '🔓'}</button>`
            + `<div class="hand-drop" data-seat="${i}" style="flex:1;min-height:60px;min-width:180px;border:1px dashed #bbb;border-radius:8px;padding:8px 4px;background:#f8f8f8;">`
            + hands[i].slice().sort((a,b)=>suitSortKey(a)-suitSortKey(b)).map(card => cardHTML(card, i)).join('')
            + `</div>`
        + `</div>`;
    }
    // Undealt row
    const allDealt = new Set(hands.flat());
    const undealt = makeDeck().filter(card => !allDealt.has(card));
    html += `<div class="hand-row" data-seat="4" style="display:flex;align-items:center;gap:18px;">`
        + `<div style="width:120px;text-align:right;"><b>Undealt</b></div>`
        + `<div style="width:40px;"></div>`
        + `<div class="hand-drop" data-seat="4" style="flex:1;min-height:60px;min-width:180px;border:1px dashed #bbb;border-radius:8px;padding:8px 4px;background:#f8f8f8;">`
        + undealt.slice().sort((a,b)=>suitSortKey(a)-suitSortKey(b)).map(card => cardHTML(card, 4)).join('')
        + `</div>`
    + `</div>`;
    html += '</div>';
    html += '<div style="text-align:center;margin-top:18px;">';
    html += '<label style="margin-right:20px;">Run analysis for: <select id="analysis-select" style="padding:6px;margin-left:8px;">';
    for (let i = 0; i < 4; i++) {
        const selected = analysisSeat === i ? 'selected' : '';
        html += `<option value="${i}" ${selected}>${SEAT_LABELS[i]}</option>`;
    }
    html += '</select></label>';
    html += '</div>';
    // Placeholder for combination UI where we'll display lead-card combinations
    html += '<div id="combinations-area" style="margin-top:8px;font-size:13px;color:#333;">';
    html += '<em>Combination viewer coming soon — used to evaluate lead strategies.</em>';
    html += '</div>';
    html += '<div style="margin-top:12px;font-size:12px;">'
        + '<span style="display:inline-block;margin-right:20px;"><span style="display:inline-block;width:16px;height:16px;background:#ff6b6b;border-radius:2px;margin-right:4px;vertical-align:middle;"></span>Red Team (Seats 1 & 3)</span>'
        + '<span style="display:inline-block;"><span style="display:inline-block;width:16px;height:16px;background:#4dabf7;border-radius:2px;margin-right:4px;vertical-align:middle;"></span>Blue Team (Seats 2 & 4)</span>'
        + '</div>';
    picker.innerHTML = html;
    
    document.getElementById('analysis-select').onchange = (e) => {
        analysisSeat = parseInt(e.target.value);
        renderHandPicker();
    };

    // Add drag/drop listeners
    document.querySelectorAll('.card').forEach(cardEl => {
        cardEl.addEventListener('dragstart', onCardDragStart);
        cardEl.addEventListener('dblclick', onCardDoubleClick);
        cardEl.addEventListener('click', onCardClick);
    });
    document.querySelectorAll('.hand-drop').forEach(dropEl => {
        dropEl.addEventListener('dragover', onHandDragOver);
        dropEl.addEventListener('drop', onHandDrop);
    });
    document.querySelectorAll('.lock-btn').forEach(btn => {
        btn.onclick = () => {
            const seat = +btn.getAttribute('data-seat');
            locked[seat] = !locked[seat];
            renderHandPicker();
        };
    });
    // Randomize / Reset removed to keep UI focused. Functions still exist if needed later.
}

function onCardDoubleClick(e) {
    const cardEl = e.target.closest('.card');
    if (!cardEl) return;
    const card = cardEl.getAttribute('data-card');
    const seat = +cardEl.getAttribute('data-seat');
    // Don't toggle lock via double-click for Seat 1 (seat index 0)
    // This preserves triple-click selection behavior for the opening lead.
    if (seat === 0) return;
    if (lockedCards.has(card)) {
        lockedCards.delete(card);
    } else {
        lockedCards.add(card);
    }
    renderHandPicker();
}

function onCardClick(e) {
    // Single-click selects/unselects the opening lead card for Seat 1
    const cardEl = e.target.closest('.card');
    if (!cardEl) return;
    const seat = +cardEl.getAttribute('data-seat');
    const card = cardEl.getAttribute('data-card');

    // Only seat 0 (Seat 1) supports selecting a lead card by single-click
    if (seat !== 0) return;

    // Toggle selection: clicking again will unselect
    if (ledCard === card) {
        ledCard = null;
    } else {
        ledCard = card;
    }
    renderHandPicker();
}

function onCardDragStart(e) {
    e.dataTransfer.setData('text/plain', JSON.stringify({
        card: e.target.getAttribute('data-card'),
        fromSeat: +e.target.getAttribute('data-seat')
    }));
}
function onHandDragOver(e) {
    e.preventDefault();
    e.currentTarget.classList.add('drop-target');
}
function onHandDrop(e) {
    e.preventDefault();
    e.currentTarget.classList.remove('drop-target');
    const data = JSON.parse(e.dataTransfer.getData('text/plain'));
    const toSeat = +e.currentTarget.getAttribute('data-seat');
    if (toSeat < 4 && locked[toSeat]) return;
    if (lockedCards.has(data.card)) return;
    // Remove from old seat
    if (data.fromSeat < 4) {
        const idx = hands[data.fromSeat].indexOf(data.card);
        if (idx !== -1) hands[data.fromSeat].splice(idx, 1);
    }
    // Add to new seat if not already present
    if (toSeat < 4) {
        if (!hands[toSeat].includes(data.card)) hands[toSeat].push(data.card);
    }
    renderHandPicker();
}

function randomizeUnlocked() {
    // Gather all unlocked cards
    let unlocked = [];
    for (let i = 0; i < 4; i++) {
        unlocked.push(...hands[i].filter(c => !lockedCards.has(c) && !locked[i]));
    }
    // Clear hands for unlocked seats
    for (let i = 0; i < 4; i++) {
        hands[i] = hands[i].filter(c => lockedCards.has(c) || locked[i]);
    }
    // Redistribute unlocked cards randomly
    unlocked.sort(() => Math.random() - 0.5);
    for (let i = 0; i < 4; i++) {
        while (hands[i].length < 5 && unlocked.length) {
            hands[i].push(unlocked.pop());
        }
    }
    renderHandPicker();
}

function resetAll() {
    hands = [[], [], [], []];
    locked = [false, false, false, false];
    lockedCards = new Set();
    renderHandPicker();
}

function dealNewGame() {
    // Fill all hands with a random deal
    let deck = makeDeck();
    hands = [[], [], [], []];
    locked = [false, false, false, false];
    for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 5; j++) {
            const idx = Math.floor(Math.random() * deck.length);
            hands[i].push(deck.splice(idx, 1)[0]);
        }
    }
}

function displayResults(results) {
    let html = '<div style="font-size:14px;">';
    results.forEach(r => {
        const aloneLabel = r.alone ? '(Alone)' : '';
        const analysisSeatTeam = SEAT_TO_TEAM[r.analysis_seat];
        const analysisSeatName = SEAT_LABELS[r.analysis_seat];
        const analysisSeatTeamName = TEAM_NAMES[analysisSeatTeam];
        const analysisSeatTeamColor = TEAM_COLORS[analysisSeatTeam];
        html += `<div style="margin:12px 0;padding:12px;border:2px solid ${analysisSeatTeamColor};border-radius:6px;background:rgba(${analysisSeatTeam===0?'255,107,107':'77,171,247'},0.05);">
            <b style="color:${analysisSeatTeamColor};">${r.trump} ${aloneLabel} (${analysisSeatName} - ${analysisSeatTeamName})</b><br/>
            EV = ${r.ev}, ${r.success_rate}% success rate<br/>
            <span style="color:#ff6b6b;"><b>Red Team:</b></span> ${r.avg_team0_tricks} avg tricks | <span style="color:#4dabf7;"><b>Blue Team:</b></span> ${r.avg_team1_tricks} avg tricks<br/>`;
        if (r.alone) {
            html += `You make a 4 point loner ${r.loner_rate}% of the time.<br/>`;
        }
        html += `You get euchred ${r.euchred_rate}% of the time.<br/>`;
        if (r.details.length > 0) {
            html += `<details><summary>Sample hands</summary><pre style="font-size:11px;overflow-x:auto;">`;
            r.details.forEach((log) => {
                html += `${log}\n`;
            });
            html += `</pre></details>`;
        }
        html += `</div>`;
    });
    html += '</div>';
    document.getElementById('results').innerHTML = html;
}

function renderSimControls() {
    const simDiv = document.getElementById('sim-controls');
    simDiv.innerHTML = `
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:12px;justify-content:center;">
            <label>Trump:
                <select id="trump-select">
                    <option value="Spades">Spades</option>
                    <option value="Hearts">Hearts</option>
                    <option value="Diamonds">Diamonds</option>
                    <option value="Clubs">Clubs</option>
                </select>
            </label>
            <label><input type="checkbox" id="alone-checkbox"> Go Alone</label>
            <label style="display:flex;align-items:center;gap:6px;">Iterations:
                <input id="iterations-input" type="number" value="500" min="10" style="width:80px;padding:4px;">
            </label>
            <button id="simulate-btn">Simulate</button>
            <button id="evaluate-btn">Evaluate Leads</button>
            <button id="newgame-btn">New Game</button>
        </div>
        <div style="text-align:center;margin-top:12px;font-size:12px;color:#666;">
            <em>Click a Seat 1 card to select it as the opening lead (highlighted in yellow). Use "Evaluate Leads" to run per-lead sims.</em>
        </div>
    `;

    document.getElementById('simulate-btn').onclick = async () => {
        const trump = document.getElementById('trump-select').value;
        if (!trump) {
            document.getElementById('results').innerHTML = '<b>Please select a trump suit before simulating.</b>';
            return;
        }
        const alone = document.getElementById('alone-checkbox').checked;
        const iterations = parseInt(document.getElementById('iterations-input').value) || 1000;
        document.getElementById('results').innerHTML = '<b>Simulating...</b>';
        try {
            // Build manual_plays: if ledCard is selected, use it as the opening lead for Seat 1
            const manual_plays = {};
            if (ledCard) {
                manual_plays["0"] = { "0": ledCard };  // Trick 0, Seat 0 (Seat 1)
                console.log('Sending ledCard:', ledCard, 'manual_plays:', manual_plays);
            } else {
                console.log('No ledCard selected');
            }
            
            const resp = await fetch('/simulate', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    hands: hands,
                    locked: locked,
                    locked_cards: Array.from(lockedCards),
                    trump: trump,
                    alone: alone,
                    analysis_seat: analysisSeat,
                    manual_plays: manual_plays,
                    iterations: iterations,
                    export_iterations: false
                })
            });
            const data = await resp.json();
            displayResults(data.results);
        } catch(e) {
            document.getElementById('results').innerHTML = `<b>Error: ${e.message}</b>`;
        }
    };

    document.getElementById('newgame-btn').onclick = () => {
        dealNewGame();
        renderHandPicker();
    };

    document.getElementById('evaluate-btn').onclick = async () => {
        await evaluateLeads();
    };
}

document.addEventListener('DOMContentLoaded', () => {
    dealNewGame();
    renderHandPicker();
    renderSimControls();
    document.getElementById('results').innerHTML = '<b>Results will appear here.</b>';
});

