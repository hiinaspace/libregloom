export type LogEntry = { revision: number; text: string; active: boolean };

export function showLog(
  list: HTMLOListElement,
  entries: LogEntry[],
  latest: number,
  restore?: (revision: number) => void,
) {
  const follow = list.scrollHeight - list.scrollTop - list.clientHeight < 32;
  const scroll = list.scrollTop;
  list.replaceChildren();
  for (const entry of entries) {
    const row = document.createElement('li');
    row.classList.toggle('undone', !entry.active);
    const number = document.createElement('span');
    number.className = 'log-revision';
    number.textContent = String(entry.revision);
    const message = document.createElement('span');
    message.textContent = entry.text;
    row.append(number, message);
    if (!entry.active) row.setAttribute('aria-label', `Rewound branch. ${entry.text}`);
    if (restore && entry.revision !== latest) {
      const restoreButton = document.createElement('button');
      restoreButton.textContent = 'Restore';
      restoreButton.setAttribute('aria-label', `Restore revision ${entry.revision}`);
      restoreButton.addEventListener('click', () => restore(entry.revision));
      row.append(restoreButton);
    }
    list.append(row);
  }
  list.scrollTop = follow ? list.scrollHeight : scroll;
}
