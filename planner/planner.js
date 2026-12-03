// Goal Planner page: goals in, ordered steps out. Methods in training steps can be swapped for
// another method of the same skill; the whole plan (time, costs, money to make) recalculates.

import { loadItems, loadBosses, loadQuests, loadMethods, loadTraining, loadFile } from '../core/data.js';
import { loadSlayer as slayerStore } from '../core/slayer-store.js';
import { plan, stageOptions } from '../core/planner.js';
import { SKILLS } from '../core/xp.js';
import { gpPerXp } from '../core/training.js';
import { loadAccount, hasAccount, freshAccount } from '../core/account.js';
import { describe } from '../core/requirements.js';
import { accountRates, rateContext, GP_TIERS } from '../core/rates.js';
let RATES = null, RATE_AT = null;

console.log('Planner: starting');
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const KEY = 'osrsplanner:plan';
const gpShort = n => { const a = Math.abs(n), s = n < 0 ? '-' : ''; return a >= 1e9 ? s + (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? s + (a / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M' : a >= 1e3 ? s + Math.round(a / 1e3) + 'K' : s + Math.round(a); };
const hrs = h => h >= 100 ? `${Math.round(h).toLocaleString('en-GB')} h` : h >= 1 ? `${h.toFixed(1)} h` : `${Math.round(h * 60)} min`;
const wiki = t => `https://oldschool.runescape.wiki/w/${encodeURI(t.replace(/ /g, '_'))}`;

let D = null, ACCOUNT = null;
let state = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } })() || { goals: [], intensity: 'balanced', swaps: [] };
state.setups ||= {};
state.gpChoices ||= {}; delete state.gpChoice;
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} };
const hideWild = () => { try { return localStorage.getItem('osrsplanner:hide-wild') === '1'; } catch { return false; } };

function goalLabel(g) {
  if (g.type === 'level') return `${g.level} ${g.skill}`;
  if (g.type === 'maxcape') return 'Max cape (all 99s)';
  if (g.type === 'questcape') return 'Quest cape (every quest)';
  if (g.type === 'diarycape') return 'Achievement diary cape (every diary)';
  if (g.type === 'quest') return D.quests[g.id]?.name || g.id;
  if (g.type === 'kc') return `${g.n} ${D.bossName(g.bossId)} kill${g.n === 1 ? '' : 's'}`;
  if (g.type === 'milestone') { const b = D.bosses.find(x => x.id === g.bossId); return b?.milestone?.label || b?.name; }
  if (g.type === 'gp') return `${gpShort(g.amount)} GP`;
}

function renderGoalForm() {
  const t = $('goal-type').value;
  const f = $('goal-fields');
  if (t === 'level') f.innerHTML = `<select id="g-skill">${SKILLS.map(s => `<option>${s}</option>`).join('')}</select><input type="number" id="g-level" min="2" max="99" value="99" aria-label="Level">`;
  else if (t === 'quest') f.innerHTML = `<input list="quest-names" id="g-quest" placeholder="Type a quest name" style="width:280px">`;
  else if (t === 'kc') f.innerHTML = `<select id="g-boss">${D.bosses.filter(b => b.category !== 'misc').sort((a, b) => a.name.localeCompare(b.name)).map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select><input type="number" id="g-n" min="1" value="50" aria-label="Kills">`;
  else if (t === 'milestone') f.innerHTML = `<select id="g-milestone"><option value="cape:questcape">Quest cape (every quest)</option><option value="cape:diarycape">Achievement diary cape (every diary)</option>${D.bosses.filter(b => b.milestone).map(b => `<option value="${b.id}">${esc(b.milestone.label)} (${esc(b.name)})</option>`).join('')}</select>`;
  else if (t === 'gp') f.innerHTML = `<input type="text" inputmode="numeric" id="g-gp" placeholder="e.g. 100,000,000" style="width:180px">`;
  else f.innerHTML = '';
}

function addGoal() {
  const t = $('goal-type').value;
  let g = null;
  if (t === 'level') g = { type: 'level', skill: $('g-skill').value, level: Math.max(2, Math.min(99, parseInt($('g-level').value) || 99)) };
  else if (t === 'maxcape') g = { type: 'maxcape' };
  else if (t === 'quest') {
    const name = $('g-quest').value.trim().toLowerCase();
    const id = Object.keys(D.quests).find(k => D.quests[k].name.toLowerCase() === name);
    if (!id) { $('g-quest').setCustomValidity('Pick a quest from the list'); $('g-quest').reportValidity(); return; }
    g = { type: 'quest', id };
  } else if (t === 'kc') g = { type: 'kc', bossId: $('g-boss').value, n: Math.max(1, parseInt($('g-n').value) || 1) };
  else if (t === 'milestone') { const v = $('g-milestone').value; g = v.startsWith('cape:') ? { type: v.slice(5) } : { type: 'milestone', bossId: v }; }
  else if (t === 'gp') { const n = Number(($('g-gp').value || '').replace(/[, ]/g, '')); if (!(n > 0)) return; g = { type: 'gp', amount: n }; }
  state.goals.push(g); save(); render();
}

function segmentHtml(step, seg) {
  const opts = stageOptions(D.training, step.skill, seg.fromLevel);
  const cur = seg.stage.swapRef || opts.find(o => o.stage.name === seg.stage.name)?.ref || opts.find(o => o.name === seg.stage.name.replace(/\s*\([^)]*\)\s*$/, ''))?.ref || '';
  const cost = seg.gp > 0 ? `<span class="cost">${gpShort(seg.gp)}</span>` : seg.gp < 0 ? `<span class="gain">+${gpShort(-seg.gp)}</span>` : '';
  const ctx = { quests: D.quests, items: D.items };
  return `<li class="seg${seg.stage.swapped ? ' swapped' : ''}">
    <span class="lv">${seg.fromLevel}–${seg.toLevel}</span>
    <select data-swap="${step.skill}|${seg.fromLevel}|${seg.toLevel}" aria-label="Method for ${step.skill} ${seg.fromLevel}-${seg.toLevel}">
      ${opts.map(o => `<option value="${o.ref}"${o.ref === cur ? ' selected' : ''}>${esc(o.name)} · ${Math.round(o.stage.xpPerHr / 1000)}K/hr${o.stage.wilderness ? ' · Wilderness' : ''}${o.track.kind !== step.track.kind ? ` (${o.track.label})` : ''}</option>`).join('')}
    </select>
    <span class="meta">${seg.hours != null ? hrs(seg.hours) : 'recurring'} ${cost}${seg.stage.xpEach || seg.stage.costPerHr ? ` · ${gpPerXp(seg.stage, D.items).toFixed(1)} gp/XP` : ''}</span>
    ${seg.stage.swapped ? `<button type="button" class="reset" data-unswap="${esc(seg.stage.swapRef)}|${step.skill}|${seg.fromLevel}" title="Back to the suggested method">↺ Back to suggested</button>` : ''}
    ${seg.stage.requires ? `<div class="note">Needs ${esc(describe(seg.stage.requires, ctx))}</div>` : ''}
    ${seg.stage.note ? `<div class="note">${esc(seg.stage.note)}</div>` : ''}
  </li>`;
}

function stepHtml(s, i) {
  if (s.kind === 'train') {
    const cost = s.gp > 0 ? `<span class="cost">${gpShort(s.gp)} cost</span>` : s.gp < 0 ? `<span class="gain">${gpShort(-s.gp)} profit</span>` : '';
    return `<li class="step train${s.estimate.segments.some(g => g.stage.swapped) ? ' changed' : ''}"><div class="head"><span class="n">${i + 1}</span><b>Train ${esc(s.skill)}</b>${s.slayer?.targets?.length ? ` <span class="muted">${esc(slayerTarget(s.slayer.targets))}</span>` : ''} ${s.untilHp ? `until ${s.untilHp} Hitpoints <span class="muted">(${esc(s.skill)} ${s.fromLevel} → ${s.toLevel})</span>` : `${s.fromLevel} → ${s.toLevel}${s.towardsHp ? ` <span class="muted">(towards ${s.towardsHp} Hitpoints)</span>` : ''}`}
      <span class="right">${hrs(s.hours)}${s.realHours > s.hours * 1.5 ? ` · ${Math.ceil(s.realHours / 24)} days of growing` : ''} ${cost}</span></div>
      ${s.costlier ? `<div class="faint" style="font-size:13px;margin:2px 0 0 26px">Not ${esc(s.costlier.label)} (${hrs(s.costlier.hours)}, ${gpShort(s.costlier.gp)}): making that much money would take longer than it saves. Swap the method to use it anyway.</div>` : ''}
      ${s.slayer ? slayerHtml(s) : `<ul class="segs">${s.estimate.segments.map(seg => segmentHtml(s, seg)).join('')}</ul>`}</li>`;
  }
  if (s.kind === 'quest') return `<li class="step quest"><div class="head"><span class="n">${i + 1}</span><b>Quest:</b> <a href="${wiki(s.name)}" target="_blank" rel="noopener">${esc(s.name)}</a>
      <span class="right">~${hrs(s.hours || 0)}${s.forTraining ? ' · unlocks a training method' : ''}${s.pulledFor ? (/^[a-z]/.test(s.pulledFor) ? ` · ${esc(s.pulledFor)}` : ` · ${s.forXp ? 'before' : 'moved earlier:'} ${esc(s.pulledFor)}${s.forXp ? '' : ' needs it'}`) : ''}</span></div>
      ${s.xp ? `<div class="faint" style="font-size:13px;margin:2px 0 0 26px">Rewards: ${Object.entries(s.xp).map(([k, n]) => `${n.toLocaleString('en-GB')} ${esc(k)} XP`).join(', ')}</div>` : ''}</li>`;
  if (s.kind === 'diary') return `<li class="step quest"><div class="head"><span class="n">${i + 1}</span><b>Diary:</b> <a href="${wiki(s.name.replace(/ (Easy|Medium|Hard|Elite) diary$/, ' Diary'))}" target="_blank" rel="noopener">${esc(s.name)}</a>
      <span class="right">~${hrs(s.hours || 0)}</span></div>
      ${s.notes?.length ? `<div class="faint" style="font-size:13px;margin:2px 0 0 26px">Also needs: ${s.notes.map(esc).join('; ')}</div>` : ''}</li>`;
  if (s.kind === 'kc') {
    const pick = s.setups.length > 1
      ? `<select data-setup="${esc(s.bossId)}" aria-label="Setup for ${esc(s.name)}">${s.setups.map(o => `<option value="${esc(o.id)}"${o.id === s.setupId ? ' selected' : ''}>${esc(o.label)} setup</option>`).join('')}</select>`
        + (s.why === 'chosen' ? ` <button type="button" class="reset" data-unsetup="${esc(s.bossId)}" title="Back to the suggested setup">↺ Back to suggested</button>` : '')
      : `<span class="muted">(${esc(s.setup)} setup)</span>`;
    const high = s.setups.find(o => o.id !== 'budget');
    const why = { affordable: 'High level: you meet its requirements and your cash stack covers its gear',
                  gear: `Budget: your cash stack doesn't cover the High level gear (${gpShort(high?.gearToBuy || 0)} to buy)`,
                  requirements: "Budget: you don't meet the High level requirements yet",
                  unknown: "Budget: the High level gear isn't in the data yet, so the planner can't tell if you can afford it" }[s.why];
    return `<li class="step kc${s.why === 'chosen' ? ' changed' : ''}"><div class="head"><span class="n">${i + 1}</span><b>Kill ${esc(s.name)}</b> × ${s.n} ${pick}
      <span class="right">${hrs(s.hours)} ${s.gp < 0 ? `<span class="gain">${gpShort(-s.gp)} profit</span>` : s.gp > 0 ? `<span class="cost">${gpShort(s.gp)} cost</span>` : ''}</span></div>${why ? `<div class="note">${why}</div>` : ''}${gearNote(s)}</li>`;
  }
  const pick = s.options?.length ? `<select data-gpmm="${esc(s.key)}" aria-label="Money maker">${s.options.map(o => `<option value="${esc(o.id)}"${o.id === s.method?.id ? ' selected' : ''}>${esc(o.name)} · ${gpShort(o.gpPerHr)}/hr${o.wilderness ? ' (Wilderness)' : ''}</option>`).join('')}</select>`
    + (state.gpChoices[s.key] ? ` <button type="button" class="reset" data-ungp="${esc(s.key)}" title="Back to the best money maker">↺ Back to suggested</button>` : '') : '';
  return `<li class="step gp${s.chosen ? ' changed' : ''}"><div class="head"><span class="n">${i + 1}</span><b>Make ${gpShort(s.amount)} GP</b> ${s.method ? `at ${pick || esc(s.method.name)}${s.method.wilderness ? ' <span class="wild">Wilderness</span>' : ''}` : '<span class="cost">no money maker available</span>'}
      <span class="right">${hrs(s.hours)}</span></div><div class="note">For ${esc(s.reason)}${s.method ? ` · ${gpShort(s.method.gpPerHr)}/hr${s.method.rising ? ' on average, rising as your cash buys better gear' : ''}${s.method.thin ? ` · <span class="warn">Survival isn't modelled: ${esc(s.method.thin)}</span>` : ''}` : ''}${s.choiceUnavailable ? ' · your chosen money maker isn\'t available yet here, so this uses the best one' : ''}</div></li>`;
}

// Gear the chosen setup still needs (not owned or in the imported bank)
function gearNote(s) {
  const rate = s.rate ? `<div class="note">Your kill rate: ${Math.round(s.rate.kph * 10) / 10}/hr (${Math.round(s.rate.factor * 100)}% of the guide's), from your DPS with your best gear.</div>` : '';
  if (s.best) return rate + `<div class="note">${s.best.buy.length ? `Fastest gear you can afford: buy ${s.best.buy.map(esc).join(', ')} (${gpShort(s.best.cost)})` : 'Nothing worth buying with your cash stack: Best Setup uses only what\'s in your bank'} · <a href="../gear/">Best Setup</a></div>`;
  if (!s.gearMissing?.length) return rate;
  const cost = s.setups.find(o => o.id === s.setupId)?.gearToBuy || 0;
  return `<div class="note">Gear to get${cost ? ` (${gpShort(cost)})` : ''}: ${s.gearMissing.map(esc).join(', ')}</div>`;
}

// A Slayer step: the master for each range (from the Slayer tab's settings), its own training style,
// expected points and the combat XP the tasks give along the way
// "on Defence until 75, then Strength": the attack style to use for the combat XP the tasks give
function slayerTarget(ts) {
  const parts = ts.map(t => t.defensive ? `${t.skill} on defensive autocast` : t.rest ? (t.level ? `${t.skill} to ${t.level}` : t.skill) : t.filled ? `${t.skill} until ${t.level}` : t.skill);
  return '· train ' + parts.join(', then ');
}
function slayerHtml(s) {
  const inten = s.slayer.intensity;
  const segs = s.estimate.segments.map(g => `<li class="seg"><span class="lv">${g.fromLevel}–${g.toLevel}</span>
      <span>${esc(g.stage.name)} · ${Math.round(g.stage.xpPerHr / 1000)}K XP/hr${g.stage.pointsPerHr != null ? ` · ${g.stage.pointsPerHr >= 0 ? '+' : ''}${Math.round(g.stage.pointsPerHr)} points/hr` : ''}</span>
      <span class="meta">${hrs(g.hours)}</span></li>`).join('');
  const xp = Object.entries(s.slayer.combatXp).map(([k, v]) => `${gpShort(v)} ${k}`).join(', ');
  return `<div class="row slayer-opts"><label class="muted">Style for this step <select data-slayer-intensity aria-label="Slayer training style">
      ${['fastest', 'balanced', 'afk'].map(k => `<option value="${k}"${k === inten ? ' selected' : ''}>${{ fastest: 'Fastest', balanced: 'Balanced', afk: 'AFK' }[k]}</option>`).join('')}</select></label>
      ${state.slayerIntensity ? '<button type="button" class="reset" data-unslayer title="Back to the plan\'s training style">↺ Back to suggested</button>' : ''}
      <a href="../slayer/">Blocks, skips and methods on the Slayer tab</a></div>
    <ul class="segs">${segs}</ul>
    ${xp ? `<div class="note">The tasks also give about ${xp} XP, with your attack style set as in the heading. The rest of the plan counts it.</div>` : ''}`;
}

// Each goal is a block of steps (the goal's own step and everything it needs first). A header row starts
// each block, with up/down buttons that move the whole block.
let LAST_ORDER = [];
const keyOf = (g, i) => g.type === 'quest' ? 'q:' + g.id : g.type === 'kc' || g.type === 'milestone' ? 'k:' + g.bossId
  : g.type === 'level' ? 'lvl:' + g.skill : ['maxcape', 'questcape', 'diarycape'].includes(g.type) ? g.type : 'gp:' + i;
function blockLabel(key) {
  const i = state.goals.findIndex((g, j) => keyOf(g, j) === key);
  if (i >= 0) return goalLabel(state.goals[i]);
  if (key.startsWith('lvl:')) return 'Max cape (all 99s)';
  return 'Other steps';
}
function stepsHtml(r) {
  const order = r.order; let cur = null, n = 0;
  return r.steps.map((s, i) => {
    let head = '';
    if (s.block !== cur) {
      cur = s.block; const bi = order.indexOf(cur);
      const btns = order.length > 1 ? `<span class="move"><button type="button" data-move="${esc(cur)}|-1"${bi <= 0 ? ' disabled' : ''} title="Do this goal earlier" aria-label="Move earlier">↑</button><button type="button" data-move="${esc(cur)}|1"${bi >= order.length - 1 ? ' disabled' : ''} title="Do this goal later" aria-label="Move later">↓</button></span>` : '';
      // numbered in the order they're done (the planner orders goals to finish them all soonest), with any goal
      // that's met on the way (e.g. 43 Prayer inside Fire cape) named alongside
      head = `<li class="block-head">${btns}<span>${++n === 1 ? 'First' : 'Then'}: ${esc(blockLabel(cur))}</span></li>`;
    }
    return head + stepHtml(s, i);
  }).join('') + (() => {
    // goals with no steps of their own: met along the way by another goal (e.g. 43 Prayer for a Fire cape) or already
    const along = state.goals.map((g, j) => keyOf(g, j)).filter(k => !order.includes(k)).map(blockLabel);
    return along.length ? `<li class="block-head"><span class="faint">Covered along the way or already met: ${esc(along.join(', '))}</span></li>` : '';
  })();
}

// Working out a plan can take a while (kill rates at each point of the plan). With kill rates it runs in a worker
// (planner/plan-worker.js), so the page stays usable and shows a progress bar; without them it's quick and runs here.
let renderToken = 0, WORKER = null, WORKER_READY = false;
function render() {
  const token = ++renderToken;
  if (!WORKER_READY) return renderNow();
  if (header()) return;
  busy(true, 0, 1);
  WORKER.postMessage({ type: 'plan', id: token, goals: state.goals, opts: planOpts(), slayer: { settings: slayerStore(), intensity: state.slayerIntensity } });
}
function busy(on, done = 0, total = 1, text = 'Working out your plan…') {
  let el = document.getElementById('busy');
  if (!el) { el = document.createElement('div'); el.id = 'busy'; el.className = 'busy'; el.setAttribute('role', 'status');
    el.innerHTML = '<span class="spinner" aria-hidden="true"></span><div class="busy-body"><span class="busy-text"></span><div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></div></div>'; document.body.append(el); }
  el.hidden = !on;
  if (on) {
    const pct = Math.max(2, Math.min(100, Math.round(100 * done / (total || 1))));
    el.querySelector('.busy-text').textContent = `${text} ${pct}%`;
    el.querySelector('.bar i').style.width = pct + '%';
    el.querySelector('.bar').setAttribute('aria-valuenow', String(pct));
  }
  document.getElementById('steps')?.classList.toggle('stale', on);
}
const planOpts = () => ({ account: ACCOUNT, intensity: state.intensity, order: state.order, swaps: state.swaps, setupChoices: state.setups, gpChoices: state.gpChoices, hideWild: hideWild(), rates: RATES });

// the goal chips and the changes note; true when there's no plan to work out
function header() {
  document.querySelectorAll('#intensity button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.i === state.intensity)));
  $('goals').innerHTML = state.goals.length ? state.goals.map((g, i) => `<span class="chip">${esc(goalLabel(g))}<button type="button" data-remove="${i}" aria-label="Remove">×</button></span>`).join('')
    : '<span class="muted">No goals yet: add one above.</span>';
  const nSetups = Object.keys(state.setups).length;
  const changes = [state.swaps.length && `${state.swaps.length} method swap${state.swaps.length > 1 ? 's' : ''}`, nSetups && `${nSetups} setup choice${nSetups > 1 ? 's' : ''}`, Object.keys(state.gpChoices).length && `${Object.keys(state.gpChoices).length} money maker choice${Object.keys(state.gpChoices).length > 1 ? 's' : ''}`, state.slayerIntensity && 'the Slayer style', state.order && 'the step order'].filter(Boolean);
  $('swaps-note').innerHTML = changes.length ? `Your changes: ${changes.join(', ')}. <button type="button" class="reset" id="clear-swaps">↺ Reset all changes</button>` : '';
  if (!state.goals.length) { $('summary').innerHTML = ''; $('steps').innerHTML = ''; $('warnings').innerHTML = ''; document.documentElement.dataset.ready = '1'; return true; }
  return false;
}

function renderNow() {
  if (header()) return;
  display(plan(state.goals, { items: D.items, training: D.training, quests: D.quests, bosses: D.bosses, methods: D.methods, diaries: D.diaries, ...planOpts(), rateAt: RATE_AT,
                              slayer: D.slayerData && { data: D.slayerData, settings: slayerStore(), intensity: state.slayerIntensity } }));
}

function display(r) {
  const t = r.totals;
  $('summary').innerHTML = `<div><span class="lbl">Time</span>${hrs(t.hours)}${t.realHours > t.hours * 1.2 ? ` <span class="muted">(${Math.ceil(t.realHours / 24)} days including growing)</span>` : ''}</div>
    <div><span class="lbl">Money to make</span>${gpShort(t.gpMade)}</div>
    <div><span class="lbl">Spent on training</span><span class="cost">${gpShort(t.gpSpent)}</span></div>
    <div><span class="lbl">Earned along the way</span><span class="gain">${gpShort(t.gpEarned)}</span></div>
    <div><span class="lbl">Steps</span>${r.steps.length}</div>`;
  $('warnings').innerHTML = r.errors.map(w => `<li class="error">${esc(w)}</li>`).join('') + r.warnings.map(w => `<li>${esc(w)}</li>`).join('');
  LAST_ORDER = r.order;
  $('steps').innerHTML = stepsHtml(r) || (r.errors.length ? '' : '<li class="muted">Nothing to do: you already meet these goals.</li>');
  document.documentElement.dataset.ready = '1';
}

async function init() {
  const [items, { bosses }, { quests }, { methods }, training, slayerData, diaries] = await Promise.all([loadItems(), loadBosses(), loadQuests(), loadMethods(), loadTraining(), loadFile('slayer.json').catch(() => null), loadFile('diaries.json').catch(() => null)]);
  D = { items: items.items, bosses, quests, methods, training, slayerData, diaries, bossName: id => bosses.find(b => b.id === id)?.name || id };
  ACCOUNT = hasAccount() ? loadAccount() : freshAccount();
  $('acct-note').innerHTML = hasAccount() ? 'Planning from your stats, quests and cash on <a href="../account/">My Account</a>.'
    : 'Planning from a brand-new account. <a href="../account/">Enter your stats</a> to plan from where you are.';
  $('quest-names').innerHTML = Object.values(quests).map(q => `<option value="${esc(q.name)}">`).join('');
  $('goal-type').addEventListener('change', renderGoalForm);
  renderGoalForm();
  $('add-goal').addEventListener('click', addGoal);
  $('goals').addEventListener('click', e => { if (e.target.dataset.remove != null) { state.goals.splice(+e.target.dataset.remove, 1); save(); render(); } });
  $('intensity').addEventListener('click', e => { if (e.target.dataset.i) { state.intensity = e.target.dataset.i; save(); render(); } });
  $('steps').addEventListener('change', e => {
    if (e.target.dataset?.slayerIntensity !== undefined) { state.slayerIntensity = e.target.value; save(); render(); return; }
    if (e.target.dataset?.gpmm !== undefined) { state.gpChoices[e.target.dataset.gpmm] = e.target.value; save(); render(); return; }
    const b = e.target.dataset?.setup; if (!b) return;
    state.setups[b] = e.target.value; save(); render();
  });
  $('steps').addEventListener('click', e => {
    const mv = e.target.closest?.('[data-move]')?.dataset.move;
    if (mv) {
      const [key, dir] = [mv.slice(0, mv.lastIndexOf('|')), +mv.slice(mv.lastIndexOf('|') + 1)];
      const order = [...LAST_ORDER], i = order.indexOf(key), j = i + dir;
      if (i < 0 || j < 0 || j >= order.length) return;
      [order[i], order[j]] = [order[j], order[i]];
      state.order = order; save(); render(); return;
    }
    if (e.target.dataset?.unslayer !== undefined) { delete state.slayerIntensity; save(); render(); return; }
    if (e.target.dataset?.ungp !== undefined) { delete state.gpChoices[e.target.dataset.ungp]; save(); render(); return; }
    const b = e.target.dataset?.unsetup; if (!b) return;
    delete state.setups[b]; save(); render();
  });
  $('swaps-note').addEventListener('click', e => { if (e.target.id === 'clear-swaps') { state.swaps = []; state.setups = {}; state.gpChoices = {}; delete state.slayerIntensity; delete state.order; save(); render(); } });
  $('steps').addEventListener('change', e => {
    const k = e.target.dataset.swap;
    if (!k) return;
    const [skill, from, to] = k.split('|');
    state.swaps = state.swaps.filter(s => !(s.skill === skill && s.fromLevel === +from));
    state.swaps.push({ skill, fromLevel: +from, toLevel: +to, ref: e.target.value });
    save(); render();
  });
  $('steps').addEventListener('click', e => {
    const k = e.target.dataset.unswap;
    if (!k) return;
    const [ref, skill, from] = k.split('|');
    state.swaps = state.swaps.filter(s => !(s.skill === skill && s.fromLevel === +from && s.ref === ref));
    save(); render();
  });
  render();
  // your kill rates (DPS from your gear): worked out once per account change, then cached
  if (hasAccount()) {
    const status = document.createElement('p');
    status.className = 'hint'; status.setAttribute('role', 'status');
    status.textContent = 'Working out your kill rates (DPS with your gear)…';
    document.querySelector('h1')?.after(status);
    RATES = await accountRates(ACCOUNT, bosses, items.items, { onProgress: (d, n) => { status.innerHTML = `<span class="spinner" aria-hidden="true"></span> Working out your kill rates (DPS with your gear)… ${d}/${n}`; } });
    const started = await startWorker(status);
    if (!started) {
      // no worker (very old browser): work it out here; the page is busy meanwhile
      RATE_AT = await rateContext(ACCOUNT, items.items);
      status.textContent = 'Planning with your kill rates…';
      await new Promise(r => setTimeout(r, 30));
      busy(true, 0, 1, 'Working out your plan (the page is busy meanwhile)…');
      await new Promise(r => requestAnimationFrame(() => setTimeout(r, 30)));
      try { renderNow(); } finally { busy(false); }
    } else render();
    status.remove();
  }
}

// the planning worker: loads the data and kill-rate context, works out what training could unlock (with progress
// in `status`), then plans on request; resolves false if workers aren't available
function startWorker(status) {
  return new Promise(resolve => {
    let w;
    try { w = new Worker(new URL('./plan-worker.js', import.meta.url), { type: 'module' }); } catch { return resolve(false); }
    const fail = () => { if (!WORKER_READY) { try { w.terminate(); } catch {} resolve(false); } };
    w.onerror = e => { console.error('planner worker:', e.message); fail(); };
    w.onmessage = ({ data: m }) => {
      if (m.type === 'warm') status.innerHTML = `<span class="spinner" aria-hidden="true"></span> Working out what training could unlock… ${m.done + 1}/${m.total}`;
      else if (m.type === 'ready') { WORKER = w; WORKER_READY = true; resolve(true); }
      else if (m.id !== renderToken) return;                       // an older plan: a newer one is on its way
      else if (m.type === 'progress') busy(true, m.done, m.total);
      else if (m.type === 'result') { busy(false); display(m.r); }
      else if (m.type === 'error') { busy(false); $('steps').innerHTML = `<li class="error">Couldn't work out the plan (${esc(m.message)}).</li>`; }
    };
    w.postMessage({ type: 'init', account: ACCOUNT });
  });
}

init().catch(err => { $('steps').innerHTML = `<li class="error">Couldn't load the app's data (${esc(err.message)}).</li>`; console.error(err); });
