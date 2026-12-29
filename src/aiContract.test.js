import { applyAiStreamEvent, buildAiStartPayload, createAiStreamState, mergeGeneratedPackage } from './aiContract';

const basePkg = {
  manifest: {
    specVersion: '1.0.0',
    entry: 'src/index.jsx',
    name: 'LiveComponent',
    version: '1.0.0'
  },
  files: {
    'manifest.json': '{"specVersion":"1.0.0"}\n',
    'src/index.jsx': '<Antd.Empty />\n',
    'src/data/label.txt': 'hello'
  }
};

describe('aiContract (.live 1.0.0)', () => {
  test('buildAiStartPayload sends files only and never legacy content/scope/props', () => {
    const payload = buildAiStartPayload({
      mode: 'generate',
      messages: [{ role: 'user', content: '生成一个卡片' }],
      pkg: basePkg,
      libs: ['lodash'],
      remotes: [{ name: 'Antd', version: '5.0.0' }],
      selection: { startLine: 1, endLine: 3, code: '<Antd.Empty />', label: 'Empty @ L1' },
      limitToSelection: true
    });

    expect(payload).toEqual({
      mode: 'generate',
      messages: [{ role: 'user', content: '生成一个卡片' }],
      files: basePkg.files,
      libs: ['lodash'],
      remotes: [{ name: 'Antd', version: '5.0.0' }],
      selection: {
        startLine: 1,
        endLine: 3,
        code: '<Antd.Empty />',
        label: 'Empty @ L1',
        path: 'src/index.jsx'
      }
    });
    expect(payload).not.toHaveProperty('content');
    expect(payload).not.toHaveProperty('scope');
    expect(payload).not.toHaveProperty('props');
  });

  test('applyAiStreamEvent accumulates file events and done payload', () => {
    let state = createAiStreamState();
    state = applyAiStreamEvent(state, { file: 'manifest.json', content: '{"specVersion":"1.0.0","entry":"src/index.jsx"}\n', done: false });
    state = applyAiStreamEvent(state, { file: 'src/index.jsx', content: '<Antd.Card />\n', done: false });
    expect(state.streamingFiles).toEqual(['manifest.json', 'src/index.jsx']);
    expect(state.done).toBe(false);

    const finalFiles = {
      'manifest.json': '{"specVersion":"1.0.0","entry":"src/index.jsx"}\n',
      'src/index.jsx': '<Antd.Card />\n'
    };
    state = applyAiStreamEvent(state, {
      done: true,
      files: finalFiles,
      manifest: { specVersion: '1.0.0', entry: 'src/index.jsx' },
      changedFiles: ['manifest.json', 'src/index.jsx'],
      errors: ['props.schema 缺失']
    });
    expect(state.done).toBe(true);
    expect(state.files).toEqual(finalFiles);
    expect(state.errors).toEqual(['props.schema 缺失']);
    expect(state.manifest.entry).toBe('src/index.jsx');
  });

  test('applyAiStreamEvent keeps text events for refine mode', () => {
    let state = createAiStreamState();
    state = applyAiStreamEvent(state, { text: '方案 A', done: false });
    state = applyAiStreamEvent(state, { text: ' 已确认', done: false });
    state = applyAiStreamEvent(state, { done: true });
    expect(state.text).toBe('方案 A 已确认');
    expect(state.done).toBe(true);
    expect(state.streamingFiles).toEqual([]);
  });

  test('mergeGeneratedPackage replaces files and keeps manifest.json in sync', () => {
    const nextManifest = { specVersion: '1.0.0', entry: 'src/index.jsx', name: 'Generated' };
    const next = mergeGeneratedPackage(basePkg, {
      files: {
        'src/index.jsx': '<Antd.Card title={props.title} />\n',
        'src/data/label.txt': 'updated'
      },
      manifest: nextManifest
    });
    expect(next.manifest).toEqual(nextManifest);
    expect(next.files['src/index.jsx']).toBe('<Antd.Card title={props.title} />\n');
    expect(next.files['src/data/label.txt']).toBe('updated');
    expect(JSON.parse(next.files['manifest.json'])).toEqual(nextManifest);
  });
});
