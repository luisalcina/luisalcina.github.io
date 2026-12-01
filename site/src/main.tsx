import React, { FormEvent, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AnimatePresence, motion } from 'framer-motion'
import { answerFromProfile, profile } from './content/profile'
import './styles.css'
import { TurnstileCheck } from './TurnstileCheck'
import { MessageText } from './MessageText'

type Message = { role: 'user' | 'assistant'; text: string }
const apiUrl = import.meta.env.VITE_LUIS_AI_ENDPOINT as string | undefined

function App() {
  const [light, setLight] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [activeCaseMark, setActiveCaseMark] = useState('AI')
  const [messages, setMessages] = useState<Message[]>([{ role: 'assistant', text: 'Hi — I’m Luis AI. Ask about Luis’s work, focus areas, or how to connect.' }])
  const [question, setQuestion] = useState('')
  const [loading, setLoading] = useState(false)
  const [chatConfig, setChatConfig] = useState<{ enabled: boolean; siteKey: string | null } | null>(null)
  const [verificationToken, setVerificationToken] = useState('')
  const [verificationVersion, setVerificationVersion] = useState(0)
  const [verificationError, setVerificationError] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const readyToAsk = Boolean(chatConfig?.enabled && verificationToken && !loading)
  useEffect(() => {
    if (!apiUrl) { setChatConfig({ enabled: false, siteKey: null }); return }
    const controller = new AbortController()
    fetch(`${apiUrl.replace(/\/$/, '')}/config`, { signal: controller.signal, cache: 'no-store' })
      .then(response => { if (!response.ok) throw new Error(); return response.json() })
      .then(config => setChatConfig({ enabled: config.enabled === true, siteKey: typeof config.siteKey === 'string' ? config.siteKey : null }))
      .catch(() => { if (!controller.signal.aborted) setChatConfig({ enabled: false, siteKey: null }) })
    return () => controller.abort()
  }, [])
  useEffect(() => { document.documentElement.dataset.theme = light ? 'light' : 'dark' }, [light])
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setPaletteOpen(v => !v) }; if (event.key === 'Escape') setPaletteOpen(false) }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey) }, [])
  const ask = async (raw: string) => {
    const text = raw.trim(); if (!text || text.length > 1200 || !readyToAsk) return
    setMessages(current => [...current, { role: 'user', text }]); setQuestion(''); setLoading(true)
    try {
      const response = await fetch(apiUrl!, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text, turnstileToken: verificationToken }), signal: AbortSignal.timeout(40000) })
      const data = await response.json() as { answer?: string; error?: string }
      if (!response.ok) { setMessages(current => [...current, { role: 'assistant', text: data.error || 'The assistant is unavailable right now. Please connect with Luis on LinkedIn.' }]); return }
      setMessages(current => [...current, { role: 'assistant', text: data.answer || answerFromProfile(text) }])
    } catch { setMessages(current => [...current, { role: 'assistant', text: 'The live assistant is temporarily unavailable. You can still connect with Luis on LinkedIn.' }]) } finally { setLoading(false); setVerificationToken(''); setVerificationError(false); setVerificationVersion(v => v + 1) }
  }
  const submit = (event: FormEvent) => { event.preventDefault(); ask(question) }
  const navigate = (id: string) => { document.querySelector(id)?.scrollIntoView({ behavior: 'smooth' }); setPaletteOpen(false) }
  return <>
    <header className="nav"><a href="#top" className="wordmark"><span>LA</span> Luis Alcina</a><nav><a href="#work">Work</a><a href="#expertise">Expertise</a><a href="#connect">Connect</a></nav><div className="nav-actions"><button className="icon-button" aria-label="Toggle color theme" onClick={() => setLight(v => !v)}>{light ? '◐' : '◑'}</button><button className="command" onClick={() => setPaletteOpen(true)}>⌘ K</button><a className="linkedin" href={profile.linkedIn} target="_blank" rel="noreferrer">LinkedIn ↗</a></div></header>
    <main id="top">
      <section className="hero section-shell"><div className="orb orb-one"/><div className="orb orb-two"/><motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .7 }}><p className="eyebrow"><i/> Technology · AI · Human outcomes</p><h1>Hi, I’m <span>Luis.</span><br/>I build systems that make business feel more <em>human.</em></h1><p className="lead"><strong>Currently: {profile.currentRole.title} at {profile.currentRole.company}.</strong> {profile.currentRole.summary}</p><div className="hero-actions"><a className="primary" href="#ask-luis">Start a conversation <b>✦</b></a><a className="secondary" href="#work">Explore my work <b>↓</b></a></div></motion.div>
        <section className="hero-chat" id="ask-luis" aria-label="Ask Luis AI"><header><div><span className="ai-mark">✦</span><div><b>Ask Luis AI</b><small><i/> Grounded in Luis’s portfolio</small></div></div></header><div className="messages" aria-live="polite">{messages.slice(-3).map((message, index) => <div key={`${message.role}-${index}`} className={`message ${message.role}`}><MessageText text={message.text}/></div>)}{loading && <div className="message assistant typing"><i/><i/><i/></div>}</div><div className="suggestions">{profile.suggestedQuestions.slice(0, 2).map(item => <button key={item} disabled={!readyToAsk} onClick={() => ask(item)}>{item}</button>)}</div>{chatConfig?.enabled && chatConfig.siteKey && <TurnstileCheck siteKey={chatConfig.siteKey} version={verificationVersion} onToken={setVerificationToken} onError={() => setVerificationError(true)} />}<p className="chat-status" role="status">{!chatConfig ? 'Connecting to the assistant…' : !chatConfig.enabled ? <>Chat is temporarily unavailable. <a href={profile.linkedIn} target="_blank" rel="noreferrer">Connect with Luis on LinkedIn</a>.</> : verificationError ? <>Verification could not load. <button type="button" onClick={() => { setVerificationError(false); setVerificationVersion(v => v + 1) }}>Try again</button></> : !verificationToken ? 'Complete the verification to send a question.' : 'Ready for your question.'}</p><form onSubmit={submit}><input ref={inputRef} value={question} maxLength={1200} onChange={event => setQuestion(event.target.value)} placeholder="Ask about my work…" aria-label="Ask Luis AI"/><button type="submit" disabled={!readyToAsk || !question.trim()} aria-label="Send question">↑</button></form></section>
      </section>
      <section id="work" className="work section-shell"><div className="section-header"><p className="eyebrow">01 / Portfolio</p><h2>Real-world systems.<br/><span>Meaningful outcomes.</span></h2><p>Selected work grounded in practical technology, thoughtful delivery, and operations that need to move faster without losing control.</p></div><div className="focus-grid">{profile.focus.map((item, index) => { const caseStudy = profile.caseStudies[index]; const isAvailable = Boolean(caseStudy); const isActive = caseStudy?.mark === activeCaseMark; const content = <><span>0{index + 1}</span><b>{item.glyph}</b><h3>{item.label}</h3><p>{item.copy}</p><div className="card-footer">{isAvailable ? 'View case study' : 'Case study in development'} <i>{isAvailable ? '↓' : '·'}</i></div></>; return isAvailable ? <motion.button type="button" aria-pressed={isActive} onClick={() => setActiveCaseMark(caseStudy.mark)} whileHover={{ y: -7 }} transition={{ type: 'spring', stiffness: 250 }} className={`focus-card ${isActive ? 'is-active' : ''}`} key={item.label}>{content}</motion.button> : <motion.div whileHover={{ y: -4 }} transition={{ type: 'spring', stiffness: 250 }} className="focus-card is-pending" key={item.label}>{content}</motion.div> })}</div><div className="case-studies">{profile.caseStudies.filter(caseStudy => caseStudy.mark === activeCaseMark).map(caseStudy => <motion.article id={`case-${caseStudy.mark.toLowerCase()}`} className="case-study" key={caseStudy.title} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .28 }}><span className="case-mark" aria-hidden="true">{caseStudy.mark}</span><div className="case-intro"><p className="eyebrow">{caseStudy.label}</p><h3>{caseStudy.title}</h3><p>{caseStudy.challenge}</p><div className="system-tags">{caseStudy.systems.map(system => <span key={system}>{system}</span>)}</div></div><div className="case-detail"><div><span className="case-label">The approach</span><p>{caseStudy.solution}</p></div><ol>{caseStudy.workflow.map((step, index) => <li key={step}><b>0{index + 1}</b>{step}</li>)}</ol><div className="impact"><span>Impact</span><p>{caseStudy.impact}</p></div></div></motion.article>)}</div></section>
      <section id="expertise" className="expertise section-shell"><p className="eyebrow">02 / The ecosystem</p><div className="expertise-layout"><h2>Strategy is the<br/><span>connection</span> between<br/>what’s possible and<br/>what’s useful.</h2><div className="constellation" aria-label="Expertise areas"><span className="core">Luis</span><span className="node n1">AI</span><span className="node n2">CCaaS</span><span className="node n3">APIs</span><span className="node n4">Automation</span><span className="node n5">Delivery</span><span className="line l1"/><span className="line l2"/><span className="line l3"/><span className="line l4"/></div></div><div className="foundation"><div className="foundation-intro"><span>Growing a strong foundation</span><p>Bringing a systems mindset to industries and platforms where reliability, context, and customer trust matter.</p></div>{profile.foundations.map((item, index) => <article key={item.label}><span>0{index + 1}</span><h3>{item.label}</h3><p>{item.copy}</p></article>)}</div></section>
      <section className="about section-shell"><p className="eyebrow">03 / Perspective</p><div><h2>Technology is only valuable when it helps people do better work.</h2><p>I’m interested in the bridge between the technical and the practical: customer experiences that feel effortless, integrations that make information useful, and AI that earns its place in the workflow.</p></div></section>
    </main>
    <footer id="connect"><div className="section-shell"><p className="eyebrow">04 / Start a conversation</p><h2>Let’s turn a complex<br/>idea into <span>something useful.</span></h2><div className="footer-row"><a className="footer-link" href={profile.linkedIn} target="_blank" rel="noreferrer">Connect on LinkedIn ↗</a><a className="footer-link" href={profile.github} target="_blank" rel="noreferrer">GitHub ↗</a><small>© {new Date().getFullYear()} Luis Alcina</small></div></div></footer>
    <AnimatePresence>{paletteOpen && <motion.div className="overlay palette-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setPaletteOpen(false)}><motion.div className="palette" onClick={event => event.stopPropagation()} initial={{ y: -16 }} animate={{ y: 0 }} exit={{ y: -16 }}><p>Jump to</p>{[['Ask Luis AI', '#ask-luis'], ['Work', '#work'], ['Expertise', '#expertise'], ['Connect', '#connect']].map(([label, id]) => <button key={id} onClick={() => navigate(id)}>{label}<span>↗</span></button>)}</motion.div></motion.div>}</AnimatePresence>
  </>
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>)
