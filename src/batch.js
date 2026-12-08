// Batches: several files, several recipients. Each recipient gets their own
// copy of every file, with its own copy ID and register entry.

/** Recipients separated by semicolons or new lines, without repeats. [''] when there are none. */
export function splitRecipients(value) {
  const list = [...new Set(String(value ?? '').split(/[;\n]/).map((s) => s.trim()).filter(Boolean))];
  return list.length ? list : [''];
}

/** "title.protected.pdf" becomes "title (Recipient).protected.pdf", with characters file systems refuse replaced. */
export function nameFor(name, to) {
  if (!to) return name;
  const safe = to.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').slice(0, 60).trim();
  return safe ? name.replace(/\.protected\.pdf$/i, ` (${safe}).protected.pdf`) : name;
}
