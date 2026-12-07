import type { ComponentChildren } from 'preact';

import { type Block, type Inline, parseMarkdown } from '../../legal/markdown';
import { currentUser } from '../../sync/scope';
import './legal.css';

function drawInline(inline: Inline, key: number): ComponentChildren {
  switch (inline.type) {
    case 'strong':
      return <strong key={key}>{inline.text}</strong>;
    case 'code':
      // Placeholders are written between backticks: the page shows them as marked blanks.
      return (
        <mark key={key} class="legal-blank">
          {inline.text}
        </mark>
      );
    case 'link':
      return (
        <a key={key} href={inline.href}>
          {inline.text}
        </a>
      );
    default:
      return inline.text;
  }
}

const drawInlines = (inlines: Inline[]): ComponentChildren => inlines.map((inline, index) => drawInline(inline, index));

function drawBlock(block: Block, key: number): ComponentChildren {
  switch (block.type) {
    case 'h1':
      return (
        <h1 key={key} id="legal-title">
          {drawInlines(block.inlines)}
        </h1>
      );
    case 'h2':
      return <h2 key={key}>{drawInlines(block.inlines)}</h2>;
    case 'quote':
      return <blockquote key={key}>{drawInlines(block.inlines)}</blockquote>;
    case 'ul':
      return (
        <ul key={key}>
          {block.items.map((item, i) => (
            <li key={i}>{drawInlines(item)}</li>
          ))}
        </ul>
      );
    default:
      return <p key={key}>{drawInlines(block.inlines)}</p>;
  }
}

export interface LegalPageProps {
  /** The Arabic Markdown source of the document. */
  source: string;
  /** The other document, for the link at the top. */
  other: { href: string; label: string };
}

/** A public document (no session): its status line first, then the text. Every document is a draft
 *  until the legal review of W21, and the line says so in plain words on the page itself. */
export function LegalPage({ source, other }: LegalPageProps) {
  const blocks = parseMarkdown(source);
  // A person known on this browser came from the settings (or will go back to them): the way back is
  // there, and the route guard sends to the sign-in if the session is gone. Nobody known: the sign-in.
  const back = currentUser() !== null ? { href: '/settings', label: 'العودة إلى الإعدادات' } : { href: '/login', label: 'الدخول' };
  return (
    <article class="legal-page" aria-labelledby="legal-title">
      <nav class="legal-nav" aria-label="روابط الوثيقة">
        <a href={back.href}>{back.label}</a>
        <a href={other.href}>{other.label}</a>
      </nav>
      <p class="legal-status" role="note">
        حالة الوثيقة: مسودة لم تُراجع قانونياً بعد.
      </p>
      {blocks.map((block, index) => drawBlock(block, index))}
    </article>
  );
}
