// ============================================================================
// VOICE — talk instead of type, in any box marked data-mic.
// ============================================================================
// Adds a small 🎤 button inside every <textarea data-mic> or <input data-mic>,
// including boxes that appear later (Coach question cards, the Board's ask
// box). Tap it, talk, tap again to stop. Your words are added to whatever is
// already in the box, so you can check or fix them before you send.
//
// Uses the browser's built-in speech-to-text (Chrome, Edge, Safari). Nothing
// is recorded or stored by this file. In browsers without it, no button shows.
// ============================================================================
(function () {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition
  if (!SR) return

  const css = document.createElement('style')
  css.textContent = `
    .vmic-wrap { position: relative; display: block; flex: 1 1 auto; min-width: 0; }
    .vmic-wrap > textarea, .vmic-wrap > input { width: 100%; padding-right: 46px; box-sizing: border-box; }
    .vmic {
      position: absolute; right: 6px; bottom: 6px; width: 34px; height: 34px; padding: 0; margin: 0;
      border-radius: 50%; border: 1px solid rgba(148,163,184,.35); background: rgba(15,23,42,.85);
      color: #fff; font-size: 16px; line-height: 1; cursor: pointer; display: flex;
      align-items: center; justify-content: center; box-shadow: none; min-height: 0;
    }
    .vmic-wrap > input + .vmic { top: 50%; bottom: auto; transform: translateY(-50%); width: 30px; height: 30px; font-size: 14px; }
    .vmic:hover { border-color: #22d3ee; }
    .vmic.on { background: #ef4444; border-color: #ef4444; animation: vmicPulse 1.4s infinite; }
    @keyframes vmicPulse {
      0% { box-shadow: 0 0 0 0 rgba(239,68,68,.55); }
      70% { box-shadow: 0 0 0 12px rgba(239,68,68,0); }
      100% { box-shadow: 0 0 0 0 rgba(239,68,68,0); }
    }`
  document.head.appendChild(css)

  let rec = null, field = null, btn = null, base = ''

  // Stop right away and drop any words still on their way (used after Send).
  function stop() {
    if (!rec) return
    const old = rec; done()
    try { old.abort() } catch (_) {}
  }

  function done() {
    if (btn) { btn.classList.remove('on'); btn.textContent = '🎤'; btn.title = 'Talk instead of typing' }
    rec = null; field = null; btn = null
  }

  function start(f, b) {
    rec = new SR()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = navigator.language || 'en-US'
    field = f; btn = b; base = f.value
    rec.onresult = e => {
      let text = ''
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript
      const sep = base && !/\s$/.test(base) ? ' ' : ''
      f.value = (base + sep + text.trim()).trimStart()
      f.dispatchEvent(new Event('input', { bubbles: true }))
    }
    rec.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed')
        alert('Your microphone is blocked for this page. Click the 🔒 or ⓘ next to the web address, allow Microphone, then try again.')
      else if (e.error !== 'no-speech' && e.error !== 'aborted')
        console.warn('[voice]', e.error)
    }
    rec.onend = () => { if (field === f) { done(); f.focus() } }
    try {
      rec.start()
      b.classList.add('on'); b.textContent = '■'; b.title = 'Stop listening'
    } catch (err) {
      done()
      alert('Could not start the microphone: ' + err.message)
    }
  }

  function attach(f) {
    if (f.dataset.micReady) return
    f.dataset.micReady = '1'
    const wrap = document.createElement('span')
    wrap.className = 'vmic-wrap'
    f.parentNode.insertBefore(wrap, f)
    wrap.appendChild(f)
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'vmic'
    b.textContent = '🎤'
    b.title = 'Talk instead of typing'
    b.setAttribute('aria-label', 'Talk instead of typing')
    // Keep the box focused so Enter-to-send still works after you talk.
    b.addEventListener('mousedown', e => e.preventDefault())
    b.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation()
      const same = field === f
      if (rec) { const old = rec; done(); try { old.stop() } catch (_) {} }
      if (!same) start(f, b)
    })
    wrap.appendChild(b)
  }

  function scan(root) {
    if (root.matches && root.matches('[data-mic]')) attach(root)
    if (root.querySelectorAll) root.querySelectorAll('[data-mic]').forEach(attach)
  }

  // Stop listening if the box disappears (panel closed, card answered).
  function watch() {
    scan(document.body)
    new MutationObserver(muts => {
      for (const m of muts) m.addedNodes.forEach(n => n.nodeType === 1 && scan(n))
      if (field && !document.body.contains(field)) stop()
    }).observe(document.body, { childList: true, subtree: true })
  }

  window.stopVoice = stop
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch)
  else watch()
})()
