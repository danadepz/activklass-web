import { useState } from 'react'
import './freism.css'

// Edit names here. Put photos in public/members/ with these file names.
const MEMBERS = [
  { name: 'Robie Dana Grace de Paz', photo: '/members/member1.png' },
  { name: 'Derick Andrew Lungcob', photo: '/members/member2.png' },
  { name: 'John Michael Roby Mendoza', photo: '/members/member3.png' },
  { name: 'Kristine Namocatcat', photo: '/members/member4.jpg' },
]

function Avatar({ name, photo }) {
  const [failed, setFailed] = useState(false)
  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()

  return failed ? (
    <div className="fz-avatar fz-avatar-fallback">{initials}</div>
  ) : (
    <img className="fz-avatar" src={photo} alt={name} onError={() => setFailed(true)} />
  )
}

export default function FreismLanding() {
  return (
    <main className="fz-root">
      <div className="fz-ring fz-ring-a" />
      <div className="fz-ring fz-ring-b" />

      <header className="fz-nav">
        <span className="fz-brand">ActivKlass</span>
      </header>

      <section className="fz-hero">
        <p className="fz-eyebrow">
          <span className="fz-star">✦</span> 82235 - FREE ELECTIVE 4
        </p>
        <h1 className="fz-title">
          FREISM <em>- 4B</em>
        </h1>
        <p className="fz-sub">From roster to remediation, now running in the cloud.</p>
      </section>

      <section className="fz-members">
        <p className="fz-eyebrow">
          <span className="fz-star">✦</span> THE TEAM
        </p>
        <h2 className="fz-heading">
          GROUP <em>MEMBERS</em>
        </h2>

        <div className="fz-panel">
          {MEMBERS.map((m, i) => (
            <article
              className="fz-card"
              key={m.name}
              style={{ animationDelay: `${0.15 * i + 0.2}s` }}
            >
              <div className="fz-card-top">
                <span className="fz-badge">{i + 1}</span>
                <span className="fz-step">MEMBER {i + 1}</span>
              </div>
              <Avatar name={m.name} photo={m.photo} />
              <h3 className="fz-name">{m.name}</h3>
            </article>
          ))}
        </div>
      </section>
    </main>
  )
}