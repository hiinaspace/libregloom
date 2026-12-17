import '../style.css';
import './zoo.css';
import { allZoo, savedFixtures } from './zoo';

const groups = new Map<string, { href: string; title: string; look: string }[]>();
for (const f of allZoo()) {
  const href = `./play.html?fixture=${f.id === 'salt-vault' ? 'salt-vault' : `zoo/${f.id}`}`;
  groups.set(f.category, [...(groups.get(f.category) ?? []), { href, title: f.title, look: f.look }]);
}
const saved = savedFixtures();
if (saved.length) groups.set('Saved in this browser', saved.map(name => ({ href: `./play.html?fixture=local/${name}`, title: name, look: '' })));
const root = document.querySelector('#zoo-groups')!;
for (const [category, items] of groups) {
  const section = document.createElement('section');
  section.className = 'zoo-group';
  const heading = document.createElement('h2');
  heading.textContent = category;
  const list = document.createElement('ul');
  for (const item of items) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = item.href;
    a.textContent = item.title;
    li.append(a);
    if (item.look) { const p = document.createElement('p'); p.textContent = item.look; li.append(p); }
    list.append(li);
  }
  section.append(heading, list);
  root.append(section);
}
