import { profile } from './content/profile'

// Render only the approved profile URL as a link; all other model output stays
// escaped React text. Accept both a raw URL and Markdown-style link text.
export function MessageText({ text }: { text: string }) {
  const parts = text.split(/((?:\[[^\]\n]+\]\()?https:\/\/(?:www\.)?linkedin\.com\/in\/luis-alcina-63272318b\/?(?![\w/-])\)?)/gi)
  return <>{parts.map((part, index) => index % 2
    ? <a key={index} href={profile.linkedIn} target="_blank" rel="noopener noreferrer">Luis on LinkedIn</a>
    : part)}</>
}
