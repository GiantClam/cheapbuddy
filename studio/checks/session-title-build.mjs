// Only the title uses the same original text as the visible message. The model
// still receives the appended asset instructions, even for an empty caption.
export function patchSessionTitle(source) {
  const before = 'history.appendSessionInfo((automation?.name || prompt.trim().replace('
  const after = 'history.appendSessionInfo((automation?.name || (interactiveStudio ? (studioOriginalPrompt ?? prompt) : prompt).trim().replace('
  const occurrences = text => source.split(text).length - 1
  if (occurrences(before) + occurrences(after) !== 1) {
    throw Error('Expected exactly one agent session title hook')
  }
  return source.replace(before, after)
}
