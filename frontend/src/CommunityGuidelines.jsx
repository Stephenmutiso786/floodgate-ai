import React from 'react';
import { ArrowLeft, ShieldCheck } from 'lucide-react';

const SECTIONS = [
  {
    title: 'Respect people and keep the community safe',
    rules: [
      'Treat people with dignity. Do not post threats, targeted harassment, bullying, hateful attacks, or content intended to intimidate someone.',
      'Do not encourage violence, self-harm, dangerous stunts, or actions that could put another person or community at risk.',
      'Do not post sexual exploitation, non-consensual intimate imagery, or graphic violence. Any sexual content involving a child, grooming, or child exploitation is prohibited and may be escalated to the appropriate authorities.',
    ],
  },
  {
    title: 'Protect privacy and personal information',
    rules: [
      'Do not publish another person’s phone number, national ID, home address, financial details, private messages, or precise live location without their clear permission.',
      'Only share photos, recordings, and identifying details of other people when you have permission and sharing does not put them at risk. Do not expose identity documents or verification evidence.',
    ],
  },
  {
    title: 'Be authentic and protect accounts',
    rules: [
      'Do not impersonate another person, public official, emergency service, organization, or FLOOD GATE staff. Clearly label parody or fan accounts.',
      'Do not run scams, phishing, malware, spam, fake giveaways, coordinated fake engagement, or attempts to steal accounts or money.',
      'Do not evade a block, suspension, or account restriction by using another account to contact or target someone.',
    ],
  },
  {
    title: 'Share content you are allowed to use',
    rules: [
      'Upload photos, videos, text, and audio that you created or have permission to share. Do not copy or repost someone else’s work in a way that violates their rights.',
      'FLOOD GATE does not provide a licensed music library. Use audio you own or are authorized to use.',
      'YouTube videos are shown through YouTube’s embedded player. Their availability and use remain subject to YouTube’s terms and the rights holder’s settings.',
    ],
  },
  {
    title: 'Keep flood and public-safety information honest',
    rules: [
      'Do not knowingly submit false flood reports, fabricate damage, or present an unverified post as an official warning.',
      'Forecasts, model output, and community posts are not local gauge measurements or official emergency instructions. Attribute sources and direct people to the relevant official authorities for urgent directions.',
      'Do not obstruct emergency response or share instructions that could expose responders or residents to danger.',
    ],
  },
  {
    title: 'Use follows, comments, and messages responsibly',
    rules: [
      'Respect other people’s boundaries in comments and private messages. Do not repeatedly send unwanted, threatening, or sexually explicit messages.',
      'Do not use comments or messages to advertise scams, distribute malware, solicit sensitive personal information, or coordinate harassment.',
    ],
  },
  {
    title: 'How reporting and moderation work',
    rules: [
      'Use the report control on a post or account when content may break these rules. Include enough context for a moderator to review it; do not retaliate against the person you report.',
      'Authorized moderators review reports and may remove content, issue a warning, limit features, suspend an account for a set period, or close an account for severe or repeated violations.',
      'A user may appeal an account action from the FLOOD GATE appeal flow. Moderation actions and appeal outcomes are recorded for review.',
    ],
  },
];

export default function CommunityGuidelines({ onBack }) {
  return <section className="fg-guidelines-view">
    <header>
      <button className="fg-guidelines-back" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to Home</button>
      <span>FLOOD GATE COMMUNITY</span>
      <h1>Community guidelines</h1>
      <p>These rules apply to public posts, profiles, comments, stories, and private messages.</p>
      <small>Updated December 31, 2026</small>
    </header>
    <aside className="fg-guidelines-safety"><ShieldCheck size={19} /><p><b>Flood safety:</b> Community posts and model forecasts are not official emergency alerts. Follow directions from the relevant emergency authorities.</p></aside>
    <div className="fg-guidelines-sections">{SECTIONS.map((section, index) => <article key={section.title}>
      <span>{String(index + 1).padStart(2, '0')}</span>
      <div><h2>{section.title}</h2><ul>{section.rules.map((rule) => <li key={rule}>{rule}</li>)}</ul></div>
    </article>)}</div>
    <footer className="fg-guidelines-moderation"><b>How moderation works</b><p>Reports are reviewed by people. This release does not claim automated nudity or copyright detection. Moderators consider the content and context, record actions, and provide an appeal path for account restrictions.</p></footer>
  </section>;
}
