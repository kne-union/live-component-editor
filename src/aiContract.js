/**
 * 新版 .live 规范（1.0.0）AI 契约：
 * - ai/start 只接受包文件树 files / pkg.files，不再传 content / scope / props
 * - ai/stream 以 SSE 推 { file, content, done: false } 逐文件事件，
 *   结束推 { done: true, files, manifest, changedFiles, errors? }
 */

const DEFAULT_ENTRY = 'src/index.jsx';

const asObject = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

export const getPackageFiles = pkg => {
  const files = asObject(pkg?.files);
  const result = {};
  Object.keys(files).forEach(path => {
    if (typeof files[path] === 'string') {
      result[path] = files[path];
    }
  });
  return result;
};

export const getPackageEntry = pkg => String(pkg?.manifest?.entry || DEFAULT_ENTRY);

/** 组装新版 ai/start 请求体 */
export const buildAiStartPayload = ({ mode, messages, pkg, libs, remotes, selection, limitToSelection } = {}) => {
  const files = getPackageFiles(pkg);
  const payload = {
    mode,
    messages: (Array.isArray(messages) ? messages : []).map(m => ({ role: m.role, content: m.content })),
    files,
    libs: Array.isArray(libs) ? libs.map(String) : [],
    remotes: Array.isArray(remotes) ? remotes : []
  };
  if (limitToSelection && selection?.code) {
    payload.selection = {
      startLine: selection.startLine,
      endLine: selection.endLine,
      code: selection.code,
      label: selection.label,
      path: getPackageEntry(pkg)
    };
  }
  return payload;
};

/** 创建一次 SSE 流的累积状态 */
export const createAiStreamState = () => ({
  text: '',
  files: {},
  streamingFiles: [],
  done: false,
  errors: null
});

/**
 * 消费单条 SSE 事件，返回新的累积状态（纯函数，便于测试）。
 * 兼容服务端文本流（refine）与结构化文件流（generate）。
 */
export const applyAiStreamEvent = (state, parsed) => {
  if (!parsed || typeof parsed !== 'object') {
    return state;
  }
  const next = {
    text: state.text,
    files: Object.assign({}, state.files),
    streamingFiles: [...state.streamingFiles],
    done: Boolean(state.done),
    errors: state.errors
  };

  if (typeof parsed.file === 'string' && typeof parsed.content === 'string') {
    next.files[parsed.file] = parsed.content;
    if (!next.streamingFiles.includes(parsed.file)) {
      next.streamingFiles.push(parsed.file);
    }
  }

  if (typeof parsed.text === 'string' && parsed.text) {
    next.text += parsed.text;
  }

  if (parsed.done) {
    next.done = true;
    if (parsed.files && typeof parsed.files === 'object') {
      next.files = Object.assign({}, parsed.files);
    }
    if (parsed.errors && Array.isArray(parsed.errors) && parsed.errors.length) {
      next.errors = parsed.errors.map(String);
    }
    if (!next.text && typeof parsed.text === 'string') {
      next.text = parsed.text;
    }
    next.manifest = parsed.manifest && typeof parsed.manifest === 'object' ? parsed.manifest : null;
    next.changedFiles = Array.isArray(parsed.changedFiles) ? parsed.changedFiles.map(String) : Object.keys(next.files);
  }

  return next;
};

/** 将 AI 生成的文件集合并到当前包（保持 manifest.json 与包对象一致） */
export const mergeGeneratedPackage = (pkg, generated = {}) => {
  const base = asObject(pkg);
  const source = asObject(generated);
  const rawFiles = asObject(source.files && Object.keys(source.files).length ? source.files : source);
  const files = Object.assign({}, getPackageFiles(base));
  Object.keys(rawFiles).forEach(path => {
    if (typeof rawFiles[path] === 'string') {
      files[path] = rawFiles[path];
    }
  });
  const manifest = source.manifest && typeof source.manifest === 'object' ? source.manifest : asObject(base.manifest);
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  if (source.manifest || typeof files['manifest.json'] !== 'string') {
    files['manifest.json'] = manifestText;
  }
  return { manifest, files };
};
