import { strict as assert } from 'assert';
import { buildChatRequest, parseOutlineReply, splitOutlineSentences } from '../../src/plugins/llm_chat';

describe('LLM Chat formatting', function() {
  [2, 3, 4].forEach(spaces => {
    it(`preserves nesting and dedents with ${spaces}-space indentation`, function() {
      const indent = ' '.repeat(spaces);
      const reply = `- Parent\n${indent}- Child\n${indent}${indent}- Grandchild\n${indent}- Sibling\n- Other`;
      assert.deepEqual(parseOutlineReply(reply), [
        { text: 'Parent', children: [{ text: 'Child', children: ['Grandchild'] }, 'Sibling'] },
        'Other',
      ]);
    });
  });

  it('accepts numbered items, tabs, blank lines and CRLF without flattening children', function() {
    assert.deepEqual(parseOutlineReply('1. Parent\r\n   1) Child\r\n\r\n\t\t- Grandchild\r\n2. Other'), [
      { text: 'Parent', children: [{ text: 'Child', children: ['Grandchild'] }] }, 'Other',
    ]);
  });

  it('preserves URLs and inline Markdown', function() {
    assert.deepEqual(parseOutlineReply('- **Research**\n  - Check https://example.com/a?x=1&y=2'), [
      { text: '**Research**', children: ['Check https://example.com/a?x=1&y=2'] },
    ]);
  });

  it('sends actual newlines and delegates sentence splitting to the parser', function() {
    const outline = 'Title\n* A. B.\n    * https://example.com';
    const request = buildChatRequest('gemma4:12b-mlx', outline);
    assert.ok(!('temperature' in request));
    assert.ok(!('reasoning_effort' in request));
    assert.equal(request.messages[0].role, 'user');
    const prompt = request.messages[0].content;
    assert.ok(prompt.includes('Answer the question or task in the first line of this outline'));
    assert.ok(prompt.includes('Keep the child nodes of the outline as-is by default'));
    assert.ok(!prompt.includes('Omit the first line'));
    assert.ok(!prompt.includes('first response line'));
    assert.ok(!prompt.includes('Join lines that are fragments'));
    assert.ok(!prompt.includes('semicolon-separated clauses'));
    assert.ok(!prompt.includes('Example input:'));
    assert.ok(prompt.endsWith('\n\nOutline:\n* Title\n* A. B.\n    * https://example.com'));
    assert.ok(!prompt.includes('\\n'));
    assert.ok(!('temperature' in buildChatRequest('other-model', outline)));
    assert.ok(!('reasoning_effort' in buildChatRequest('other-model', outline)));
  });

  it('omits reasoning_effort by default and sends it only when configured', function() {
    const outline = 'Title\n* Item';
    const request = buildChatRequest('gemma4:12b-mlx', outline, 'none');
    assert.equal(request.reasoning_effort, 'none');
    assert.ok(!('temperature' in request));
    assert.ok(!('reasoning_effort' in buildChatRequest('gemma4:12b-mlx', outline, '')));
    assert.ok(!('reasoning_effort' in buildChatRequest('gemma4:12b-mlx', outline)));
    assert.equal(buildChatRequest('other-model', outline, 'high').reasoning_effort, 'high');
  });
});

describe('LLM Chat deterministic outline repair', function() {
  it('repairs repeated markers before sending the outline to the model', function() {
    const outline = '- Question\n- - Parent\n-   - Child\n-     - Grandchild\n- - Other';
    assert.deepEqual(parseOutlineReply(outline), [
      { text: 'Question', children: [
        { text: 'Parent', children: [{ text: 'Child', children: ['Grandchild'] }] }, 'Other',
      ] },
    ]);
    assert.ok(buildChatRequest('gemma4:12b-mlx', outline).messages[0].content.endsWith(
      'Outline:\n* Question\n    * Parent\n        * Child\n            * Grandchild\n    * Other'
    ));
  });

  it('splits periods and semicolons into sibling children before existing children', function() {
    assert.deepEqual(splitOutlineSentences([
      { text: 'First. Second; third.', children: [{ text: 'Existing; detail', children: ['Leaf'] }] },
      'Other',
    ]), [
      { text: 'First.', children: ['Second;', 'third.', { text: 'Existing;', children: ['detail', 'Leaf'] }] },
      'Other',
    ]);
  });

  it('preserves URLs, versions, abbreviations, links and inline code', function() {
    const text = 'Dr. Smith uses v4.5.1, e.g. here; see https://example.com/a;b?q=x.y ' +
      'and [a; b](https://example.com) with `a; b. c`; finish.';
    assert.deepEqual(splitOutlineSentences([text]), [{ text: 'Dr. Smith uses v4.5.1, e.g. here;', children: [
      'see https://example.com/a;b?q=x.y and [a; b](https://example.com) with `a; b. c`;', 'finish.',
    ] }]);
  });
  it('splits sentences and clauses without intervening whitespace', function() {
    assert.deepEqual(splitOutlineSentences(['Go home.Now rest;then continue.Done.']), [
      { text: 'Go home.', children: ['Now rest;', 'then continue.', 'Done.'] },
    ]);
    assert.deepEqual(splitOutlineSentences(['Wait...Now continue.']), [
      { text: 'Wait...', children: ['Now continue.'] },
    ]);
  });

  it('does not split decimal numbers, filenames, or protected text without spaces', function() {
    const text = 'Use v4.5.1 and package.json at example.com with Dr.Smith, ' +
      'https://example.com/Home.Now;x=1 and `home.Now;then`;finish.';
    assert.deepEqual(splitOutlineSentences([text]), [
      { text: text.slice(0, -7), children: ['finish.'] },
    ]);
  });

});
