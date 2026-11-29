// ui/chat.js: the AI advisor chat at the bottom of the board. Ask about what just happened or what to do next.
// Each question is sent with the live game state (board.js chatContext()) to the local server, which forwards it to
// OpenRouter (POST /api/chat). Without the server or a key, the chat explains how to turn it on.
import { $, esc } from './dom.js';
import { icon } from './icons.js';

const S = { messages: [], busy: false, open: false, available: false, model: '', getContext: () => ({}) };
const SUGGESTIONS = ['What just happened, and why?', 'Which card should we play next?', 'What is our biggest risk right now?'];
const SETUP = 'The AI chat runs through the local server with an OpenRouter key. In a terminal:\n\n`export OPENROUTER_API_KEY=your-key`\n`python3 game/server.py`\n\nthen open http://localhost:8000. The key stays in that terminal: it is never written to a file or sent to the browser.';

// Minimal, safe formatting for replies: paragraphs, "- " bullets, **bold**, `code`. Everything is escaped first.
function format(text) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const isBullet = (l) => /^\s*[-•*]\s+/.test(l);
  return String(text).trim().split(/\n{2,}/).map((block) => {
    // Runs of bullet lines become a list; other lines stay a paragraph (a lead-in line followed by bullets works too).
    const out = [];
    let para = [];
    let list = [];
    const flushPara = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; };
    const flushList = () => { if (list.length) out.push(`<ul>${list.map((l) => `<li>${inline(l.replace(/^\s*[-•*]\s+/, ''))}</li>`).join('')}</ul>`); list = []; };
    for (const l of block.split('\n')) {
      if (isBullet(l)) { flushPara(); list.push(l); } else { flushList(); para.push(l); }
    }
    flushPara();
    flushList();
    return out.join('');
  }).join('');
}

function render() {
  const log = $('#chatLog');
  if (!log) return;
  if (!S.messages.length) {
    log.innerHTML = `<div class="chat-empty"><p>Ask about the agents' reactions, the numbers, or what to do next. Answers use the current game state.</p>
      <div class="chat-sugs">${SUGGESTIONS.map((q) => `<button type="button" class="chat-sug" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div></div>`;
    log.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => ask(b.dataset.q)));
  } else {
    log.innerHTML = S.messages.map((m) => `<div class="chat-msg ${m.role}${m.note ? ' note' : ''}${m.error ? ' error' : ''}">${m.role === 'assistant' ? `<span class="chat-av">${icon('bolt', 'tiny')}</span>` : ''}<div class="chat-text">${format(m.content)}</div></div>`).join('')
      + (S.busy ? `<div class="chat-msg assistant typing"><span class="chat-av">${icon('bolt', 'tiny')}</span><div class="chat-text"><span class="dots"><i></i><i></i><i></i></span> Thinking about the board…</div></div>` : '');
  }
  log.scrollTop = log.scrollHeight;
  $('#chatPanel').classList.toggle('hidden', !S.open);
  $('#chatToggle').setAttribute('aria-expanded', String(S.open));
  $('#chatToggle').innerHTML = icon(S.open ? 'chevronDown' : 'chevronUp');
  $('#chatSend').disabled = S.busy;
  $('#chatClear').classList.toggle('hidden', !S.messages.length);
}

export async function ask(question) {
  const q = String(question || '').trim();
  if (!q || S.busy) return;
  S.open = true;
  S.messages.push({ role: 'user', content: q });
  if (!S.available) {
    S.messages.push({ role: 'assistant', content: SETUP, note: true });
    render();
    return;
  }
  S.busy = true;
  render();
  try {
    const history = S.messages.filter((m) => !m.note && !m.error).map((m) => ({ role: m.role, content: m.content }));
    const r = await fetch('api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: history, context: S.getContext() }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.reply) throw new Error(data.error || `server returned ${r.status}`);
    S.messages.push({ role: 'assistant', content: data.reply });
  } catch (e) {
    S.messages.push({ role: 'assistant', content: `Sorry, I could not get an answer (${e.message}).`, error: true });
  } finally {
    S.busy = false;
    render();
  }
}

export function initChat({ available, model, getContext }) {
  S.available = !!available;
  S.model = model || '';
  S.getContext = getContext || S.getContext;
  const root = $('#chat');
  if (!root) return;
  root.innerHTML = `
    <div class="chat-panel hidden" id="chatPanel" role="log" aria-label="AI advisor conversation">
      <div class="chat-head"><span class="chat-title">${icon('bolt', 'tiny')} AI advisor</span>
        <span class="chat-model">${S.available ? esc(S.model ? `via OpenRouter · ${S.model}` : 'via OpenRouter') : 'not connected'}</span>
        <button type="button" class="ghost small hidden" id="chatClear">New chat</button></div>
      <div class="chat-log" id="chatLog"></div>
    </div>
    <div class="chat-bar">
      <span class="chat-ic">${icon('bolt')}</span>
      <input id="chatInput" type="text" autocomplete="off" placeholder="Ask the AI advisor about the changes, or what to do next…" aria-label="Ask the AI advisor">
      <button type="button" class="primary" id="chatSend">Ask</button>
      <button type="button" class="iconbtn" id="chatToggle" aria-expanded="false" aria-controls="chatPanel" title="Show or hide the conversation"></button>
    </div>`;
  const send = () => { const inp = $('#chatInput'); const q = inp.value; inp.value = ''; ask(q); };
  $('#chatSend').onclick = send;
  $('#chatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault?.(); send(); } });
  $('#chatInput').addEventListener('focus', () => { if (!S.open) { S.open = true; render(); } });
  $('#chatToggle').onclick = () => { S.open = !S.open; render(); };
  $('#chatClear').onclick = () => { S.messages = []; render(); };
  render();
}

export const chatState = () => S;
