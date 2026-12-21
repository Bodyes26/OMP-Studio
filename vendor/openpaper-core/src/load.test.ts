import { describe, expect, it } from 'vitest';
import { createDocument } from './model/document.ts';
import { loadDocument } from './load.ts';

describe('loadDocument', () => {
  it('cleans stored SVG like imported SVG and keeps the keyframes its sheet defines', () => {
    const doc = createDocument({ name: 'Stored' });
    const root = doc.pages[doc.pageList[0]!.id]!.rootId;
    doc.nodes[root]!.children.push('1-0');
    doc.nodes['1-0'] = {
      id: '1-0',
      component: 'SVG',
      label: 'Spinner',
      parentId: root,
      children: [],
      styles: {},
      isVisible: true,
      isLocked: false,
      svg: '<svg viewBox="0 0 4 4" onload="alert(1)"><style>@keyframes spin{to{transform:rotate(1turn)}} .a{animation:spin 1s}</style><rect class="a"/></svg>',
    };
    const loaded = loadDocument(JSON.parse(JSON.stringify(doc)));
    expect(loaded.nodes['1-0']!.svg).not.toContain('onload');
    expect(loaded.keyframes.map((k) => k.name)).toEqual(['spin']);
  });

  it('fills the parts older files leave out', () => {
    const raw = JSON.parse(JSON.stringify(createDocument())) as Record<string, unknown>;
    delete raw.keyframes;
    delete raw.users;
    const loaded = loadDocument(raw);
    expect(loaded.keyframes).toEqual([]);
    expect(loaded.users).toEqual({});
  });
});
