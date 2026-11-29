import TestCase from '../testcase';
import { readFileSync } from 'fs';
import { join } from 'path';
import { parseOutlineReply, splitOutlineSentences } from '../../src/shared/outline_format';

describe('local outline formatter', function() {
  ['ctrl+F', 'meta+F'].forEach(key => {
    [false, true].forEach(insert => {
      it(`formats the selected subtree with ${key} in ${insert ? 'insert' : 'normal'} mode and undoes together`, async function() {
        const original = [
          { text: 'First. Second; third.', children: [{ text: 'Child; detail', collapsed: true, children: ['Leaf'] }] },
          'Unrelated. Unchanged;',
        ];
        const t = new TestCase(original);
        if (insert) {
          t.sendKey('i');
        }
        t.sendKey(key);
        t.expect([
          { text: 'First.', children: ['Second;', 'third.',
            { text: 'Child;', collapsed: true, children: ['detail', 'Leaf'] },
          ] },
          'Unrelated. Unchanged;',
        ]);
        if (insert) {
          t.sendKey('esc');
        }
        t.sendKey('u');
        t.expect(original);
        await t.done();
      });
    });
  });

  it('repairs Markdown embedded in a node without deleting existing children', async function() {
    const t = new TestCase([
      { text: '- Title\n- - Parent\n-   - Child; detail\n- - Other', children: ['Existing'] },
    ]);
    t.sendKey('ctrl+F');
    t.expect([{ text: 'Title', children: [
      { text: 'Parent', children: [{ text: 'Child;', children: ['detail'] }] }, 'Other', 'Existing',
    ] }]);
    await t.done();
  });
  it('does not change already formatted content on a second run', async function() {
    const expected = [{ text: 'First.', children: ['Second;', 'third.'] }];
    const t = new TestCase(expected);
    t.sendKey('ctrl+F');
    t.sendKey('meta+F');
    t.expect(expected);
    await t.done();
  });

  it('leaves an edit-locked subtree untouched', async function() {
    const original = [{ text: 'First. Second;', children: ['Child; detail'] }];
    const t = new TestCase(original);
    t.lockCurrentSubtree();
    t.sendKey('ctrl+F');
    t.expect(original);
    t.unlockCurrentSubtree();
    await t.done();
  });

  it('repairs indentation spread across sibling rows before cleaning their markers', async function() {
    const original = [{ text: 'Question', children: [
      '- - Overview. More detail;',
      '-   - TSLint',
      { text: '-     - Rules', collapsed: true, children: ['Existing metadata-bearing child'] },
      '-   - ESLint',
      '-     - React',
      '- - Overlap',
      '-   - Equality',
      '-     - Detail; another',
    ] }, 'Unrelated'];
    const t = new TestCase(original);
    t.sendKey('ctrl+F');
    const expected = [{ text: 'Question', children: [
      { text: 'Overview.', children: ['More detail;',
        { text: 'TSLint', children: [
          { text: 'Rules', collapsed: true, children: ['Existing metadata-bearing child'] },
        ] },
        { text: 'ESLint', children: ['React'] },
      ] },
      { text: 'Overlap', children: [
        { text: 'Equality', children: [{ text: 'Detail;', children: ['another'] }] },
      ] },
    ] }, 'Unrelated'];
    t.expect(expected);
    t.sendKey('meta+F');
    t.expect(expected);
    t.sendKey('u');
    t.sendKey('u');
    t.expect(original);
    await t.done();
  });

  [false, true].forEach(stripOuterMarker => {
    it(`repairs the supplied linter comparison as separate rows (outer marker removed: ${stripOuterMarker})`, async function() {
      const sample = readFileSync(join(__dirname, '../fixtures/outline-format-linters.md'), 'utf8').trim();
      const lines = sample.split('\n').map(line => stripOuterMarker ? line.replace(/^- /, '') : line);
      const t = new TestCase([{ text: lines[0], children: lines.slice(1) }]);
      const expected = splitOutlineSentences(parseOutlineReply(sample));
      t.sendKey('ctrl+F');
      t.expect(expected);
      t.sendKey('meta+F');
      t.expect(expected);
      await t.done();
    });
  });

  [false, true].forEach(pasted => {
    it(`indents the interpretation sample following the selected row (pasted: ${pasted})`, async function() {
      const source = [
        '- The LLM is still useful for repairs requiring interpretation:',
        '- - Joining sentence fragments across lines.',
        '- - Recovering missing breaks in merged text like no-eval- switch default.',
        '- - Inferring hierarchy when indentation is missing entirely.',
      ];
      const original = [...source.map(line => pasted ? line.replace(/^- /, '') : line), 'Unrelated'];
      const t = new TestCase(original);
      t.sendKey('ctrl+F');
      t.expect([{ text: 'The LLM is still useful for repairs requiring interpretation:', children: [
        'Joining sentence fragments across lines.',
        'Recovering missing breaks in merged text like no-eval- switch default.',
        'Inferring hierarchy when indentation is missing entirely.',
      ] }, 'Unrelated']);
      t.sendKey('u');
      t.expect(original);
      await t.done();
    });
  });

  it('splits missing-space sentences through the local shortcut', async function() {
    const t = new TestCase(['Go home.Now rest;then continue.']);
    t.sendKey('ctrl+F');
    t.expect([{ text: 'Go home.', children: ['Now rest;', 'then continue.'] }]);
    await t.done();
  });

});
