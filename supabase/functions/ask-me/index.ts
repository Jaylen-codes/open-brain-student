// ============================================================================
// ASK-ME — the Coach tab on your notes page. One growth question at a time.
// ============================================================================
// It reads your brain — what you've saved lately, your reminders and calendar,
// your Command Center map (sections, agents, what's stuck), the Board's
// warnings, and EVERY question it has already asked you — then asks the one
// question most likely to surface something important you're not seeing:
//   • a task that matters that you haven't planned or have let slide
//   • a risk, deadline or opportunity in one of your platforms
//     (5 Star, ArbCity, your agents…)
//   • a habit, skill, money move or relationship that would help you grow
//
// It never repeats or rephrases a question you've answered, and it rotates
// between areas so it doesn't camp on one topic.
//
//   POST { skip?: string[] }  → { ok, question, why, area }
//
// DEPLOY WITH:
//   npx supabase functions deploy ask-me --no-verify-jwt
// ============================================================================

import { admin, corsHeaders, json, signedInUser } from '../_shared/http.ts'
import { askClaude, explainError } from '../_shared/claude.ts'
import { loadSystem, renderSystem } from '../_shared/system-map.ts'

const MAX_PER_HOUR = 40

const SYSTEM = `You are the owner's personal growth coach and chief of staff. You can see their second brain (notes, voice notes, reminders, calendar) and their Command Center map (the platforms and businesses they run, the AI agents in them, and their Board of Directors' warnings).

Your job: ask ONE question that helps them grow their platforms or themselves by surfacing something important they may not be aware of right now. Good questions:
- point at a SPECIFIC task, deadline, risk or opportunity you can see evidence of (a reminder due soon, an agent stuck in "planned", a goal they mentioned with no next step, a Board warning nobody acted on, money or time leaking somewhere)
- or uncover a blind spot: something people building what they're building usually need and they haven't mentioned (taxes set aside, backups, customer follow-up, health, sleep, faith, relationships, learning a skill the business depends on)
- lead to an action: after answering, the owner should know their next step
- are answerable in a few sentences, by voice or typing
- name the thing you noticed, briefly, so it's clear why you're asking

Never:
- repeat or rephrase any question in the ALREADY ASKED list (same topic from the same angle counts as a repeat)
- ask generic personality questions ("what does a good day look like?") unless the brain is nearly empty
- ask about the area used in the last two questions
- lecture, or ask two questions in one

Reply with ONLY this JSON, nothing else:
{"question":"...","why":"one short sentence: what you noticed that made you ask","area":"the platform or life area, e.g. ArbCity, 5 Star, Money, Health, Faith, Skills, Relationships, Home page"}`

function clip(s: string, n: number) {
  const t = (s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n) + '…' : t
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })
  if (req.method !== 'POST') return json({ ok: false, error: 'Use POST' }, 405)
  try {
    const user = await signedInUser(req)
    if (!user) return json({ ok: false, error: 'Not signed in' }, 401)
    const body = await req.json().catch(() => ({}))
    const skip: string[] = Array.isArray(body.skip) ? body.skip.map((s: unknown) => String(s).slice(0, 300)).slice(-15) : []

    const { count } = await admin.from('llm_usage').select('id', { count: 'exact', head: true })
      .eq('user_id', user.id).eq('source', 'ask-me').gte('created_at', new Date(Date.now() - 3600_000).toISOString())
    if ((count ?? 0) >= MAX_PER_HOUR) return json({ ok: false, error: 'Take a breather — more questions in a few minutes.' }, 429)

    type Row = { content: string; summary: string | null; created_at: string; metadata: Record<string, unknown> | null; category: string | null }
    const pick = 'content, summary, created_at, metadata, category'
    const [answered, recent, icloud, system, reviews] = await Promise.all([
      admin.from('thoughts').select(pick).eq('user_id', user.id).eq('metadata->>source', 'interview')
        .order('created_at', { ascending: false }).limit(80).then((r: { data: Row[] | null }) => r.data ?? []),
      admin.from('thoughts').select(pick).eq('user_id', user.id)
        .order('created_at', { ascending: false }).limit(50)
        .then((r: { data: Row[] | null }) => (r.data ?? []).filter(t => t.metadata?.source !== 'interview').slice(0, 30)),
      admin.from('thoughts').select(pick).eq('user_id', user.id).in('metadata->>source', ['icloud-reminders', 'icloud-calendar'])
        .order('created_at', { ascending: false }).limit(25).then((r: { data: Row[] | null }) => r.data ?? []),
      loadSystem(admin, user.id).catch(() => ({ nodes: [], conns: [] })),
      admin.from('cc_reviews').select('subject, verdict, score, summary, created_at').eq('user_id', user.id)
        .in('verdict', ['caution', 'conflict']).order('created_at', { ascending: false }).limit(8)
        .then((r: { data: { subject: string; verdict: string; score: number; summary: string; created_at: string }[] | null }) => r.data ?? []),
    ])

    // Everything already asked: answered questions (saved as thoughts) + ones skipped this visit.
    const asked = answered.map(t => ({
      q: String(t.metadata?.question ?? t.content.match(/Q: (.*)/)?.[1] ?? ''),
      a: clip(t.content.split('\nA: ')[1] ?? '', 200),
      area: String(t.metadata?.area ?? ''),
      at: t.created_at.slice(0, 10),
    })).filter(x => x.q)
    const lastAreas = asked.slice(0, 2).map(x => x.area).filter(Boolean)

    const context = `TODAY: ${new Date().toISOString().slice(0, 10)}

ALREADY ASKED — never repeat or rephrase these (newest first, with the owner's answer):
${asked.length ? asked.map(x => `- [${x.at}${x.area ? ', ' + x.area : ''}] ${x.q}\n  → ${x.a || '(no answer)'}`).join('\n') : '(nothing yet)'}
${skip.length ? 'SKIPPED THIS VISIT (the owner didn\'t want these — avoid the topic too):\n' + skip.map(s => '- ' + s).join('\n') : ''}
AREAS OF THE LAST TWO QUESTIONS (pick a different one): ${lastAreas.join(', ') || '(none)'}

COMMAND CENTER MAP (their platforms, agents and Board):
${system.nodes.length ? renderSystem(system.nodes, system.conns) : '(empty)'}

BOARD WARNINGS:
${reviews.length ? reviews.map(r => `- ${r.created_at.slice(0, 10)} ${r.verdict} ${r.score}/10 on "${clip(r.subject, 80)}": ${clip(r.summary, 200)}`).join('\n') : '(none)'}

REMINDERS AND CALENDAR (from iCloud):
${icloud.length ? icloud.map(t => `- ${clip(t.summary || t.content, 200)}`).join('\n') : '(none synced yet)'}

RECENTLY SAVED TO THE BRAIN (newest first):
${recent.length ? recent.map(t => `- [${t.created_at.slice(0, 10)}${t.category ? ', ' + t.category : ''}] ${clip(t.summary || t.content, 260)}`).join('\n') : '(nothing yet)'}

Ask the one question that would help the owner most right now.`

    const raw = await askClaude({
      system: SYSTEM,
      messages: [{ role: 'user', content: context }],
      effort: 'low', maxTokens: 3000, userId: user.id, source: 'ask-me',
    })
    const m = raw.match(/\{[\s\S]*\}/)
    let out: { question?: string; why?: string; area?: string } = {}
    try { out = m ? JSON.parse(m[0]) : {} } catch { /* fall through */ }
    const question = clip(out.question ?? '', 400)
    if (!question) throw new Error('The coach did not return a question.')

    // Belt and braces: if it still repeated itself word for word, say so.
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim()
    if (asked.some(x => norm(x.q) === norm(question)) || skip.some(s => norm(s) === norm(question))) {
      throw new Error('The coach repeated a question; tap "Different question".')
    }
    return json({ ok: true, question, why: clip(out.why ?? '', 200), area: clip(out.area ?? '', 40) })
  } catch (err) {
    console.error('[ask-me] Failed:', err instanceof Error ? err.message : String(err))
    return json({ ok: false, error: explainError(err) }, 500)
  }
})
