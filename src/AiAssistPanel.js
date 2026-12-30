import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Flex, Input, Space, Typography, Tag } from 'antd';
import { SendOutlined, ThunderboltOutlined, MenuFoldOutlined } from '@ant-design/icons';
import createAjax from '@kne/axios-fetch';
import { getPreset, getLibs } from '@kne/live-package';
import { MarkdownComponents as HtmlMarkdown } from '@kne/markdown-components-render';
import useRefCallback from '@kne/use-ref-callback';
import { createSiteApi, isLocalStorageHost } from './siteApi';
import { collectRemotesPayload } from './aiSelection';
import { buildAiStartPayload, createAiStreamState, applyAiStreamEvent } from './aiContract';
import AiIcon from './AiIcon';
import style from './style.module.scss';

const { Text } = Typography;
const { TextArea } = Input;

const createStreamAjax = () =>
  createAjax({
    errorHandler: () => {}
  });

const AiAssistPanel = ({ siteHost, pkg, libs, selection, limitToSelection, onLimitToSelectionChange, onApplyGenerate, onCollapse, formatMessage }) => {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [streamingFiles, setStreamingFiles] = useState([]);
  const sseRef = useRef(null);
  const listRef = useRef(null);
  const mountedRef = useRef(true);
  const runIdRef = useRef(0);

  const stopStream = useRefCallback(() => {
    runIdRef.current += 1;
    sseRef.current?.close?.();
    sseRef.current = null;
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopStream();
    };
  }, [stopStream]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, streamingText, streamingFiles]);

  const buildPayload = useRefCallback((mode, nextMessages) => {
    const remotes = collectRemotesPayload(getPreset().remotes);
    const libKeys = Object.keys(Object.assign({}, getLibs(), libs || {}));
    return buildAiStartPayload({
      mode,
      messages: nextMessages,
      pkg,
      libs: libKeys,
      remotes,
      selection,
      limitToSelection
    });
  });

  const runStream = useRefCallback(async ({ mode, nextMessages, onDone }) => {
    if (!siteHost || isLocalStorageHost(siteHost)) {
      return;
    }
    stopStream();
    const runId = runIdRef.current;
    const isActive = () => mountedRef.current && runIdRef.current === runId;
    setLoading(true);
    setStreamingText('');
    setStreamingFiles([]);
    try {
      const api = createSiteApi(siteHost);
      const { streamToken } = await api.aiStart(buildPayload(mode, nextMessages));
      if (!isActive()) {
        return;
      }
      if (!streamToken) {
        throw new Error('missing streamToken');
      }
      const ajax = createStreamAjax();
      let state = createAiStreamState();
      const client = await ajax.sse({
        url: `${String(siteHost).replace(/\/$/, '')}/ai/stream`,
        params: { token: streamToken },
        onMessage: parsed => {
          if (!isActive()) {
            return;
          }
          state = applyAiStreamEvent(state, parsed);
          if (state.streamingFiles.length) {
            setStreamingFiles([...state.streamingFiles]);
          }
          if (state.text) {
            setStreamingText(state.text);
          }
          if (state.done) {
            onDone?.(state);
            setStreamingText('');
            setStreamingFiles([]);
            setLoading(false);
            stopStream();
          }
        },
        onError: error => {
          if (!isActive()) {
            return;
          }
          setLoading(false);
          setStreamingText('');
          setStreamingFiles([]);
          const reason = typeof error === 'string' ? error : error?.message || '';
          setMessages(prev => [...prev, { role: 'assistant', content: formatMessage({ id: 'AiMsgFail' }, { msg: reason }) }]);
          stopStream();
        }
      });
      if (!isActive()) {
        client?.close?.();
        return;
      }
      sseRef.current = client;
    } catch (e) {
      if (!isActive()) {
        return;
      }
      setLoading(false);
      setStreamingText('');
      setStreamingFiles([]);
      setMessages(prev => [...prev, { role: 'assistant', content: formatMessage({ id: 'AiMsgFail' }, { msg: e.message || '' }) }]);
    }
  });

  const handleSend = useRefCallback(async () => {
    const text = input.trim();
    if (!text || loading) {
      return;
    }
    const userMsg = { role: 'user', content: text };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInput('');
    await runStream({
      mode: 'refine',
      nextMessages,
      onDone: ({ text: reply }) => {
        setMessages(prev => [...prev, { role: 'assistant', content: reply || '' }]);
      }
    });
  });

  const handleGenerate = useRefCallback(async () => {
    if (loading) {
      return;
    }
    await runStream({
      mode: 'generate',
      nextMessages: messages,
      onDone: ({ files, manifest, changedFiles, errors }) => {
        const hasFiles = Object.keys(files || {}).length > 0;
        const written = hasFiles ? onApplyGenerate?.({ files, manifest, changedFiles }) : false;
        const errorDetail = errors?.length ? `\n\n**${formatMessage({ id: 'AiMsgGenerateErrors' })}**\n${errors.map(item => `- ${item}`).join('\n')}` : '';
        setMessages(prev => [
          ...prev,
          {
            role: 'assistant',
            content: `${written ? formatMessage({ id: 'AiMsgGenerateDone' }) : formatMessage({ id: 'AiMsgGenerateEmpty' })}${errorDetail}`
          }
        ]);
      }
    });
  });

  const streamingContent = streamingText || (streamingFiles.length ? `写入 .live 文件：${streamingFiles.join('、')}` : '');
  const displayMessages = streamingContent ? [...messages, { role: 'assistant', content: streamingContent, streaming: true }] : messages;

  return (
    <div className={style['ai-panel']}>
      <Flex justify="space-between" align="center" className={style['ai-panel-header']}>
        <Space size={6}>
          <AiIcon />
          <Text strong>{formatMessage({ id: 'AiTitle' })}</Text>
        </Space>
        {onCollapse && <Button type="text" size="small" icon={<MenuFoldOutlined />} onClick={onCollapse} title={formatMessage({ id: 'AiCollapse' })} />}
      </Flex>

      <div className={style['ai-panel-scope']}>
        <Checkbox checked={limitToSelection} disabled={!selection?.code} onChange={e => onLimitToSelectionChange?.(e.target.checked)}>
          {formatMessage({ id: 'AiLimitSelection' })}
        </Checkbox>
        {selection?.label ? (
          <Tag className={style['ai-selection-tag']}>{selection.label}</Tag>
        ) : (
          <Text type="secondary" className={style['ai-selection-hint']}>
            {formatMessage({ id: 'AiNoSelection' })}
          </Text>
        )}
      </div>

      <div className={style['ai-panel-messages']} ref={listRef}>
        {!displayMessages.length && <Text type="secondary">{formatMessage({ id: 'AiEmptyHint' })}</Text>}
        {displayMessages.map((msg, index) => (
          <div key={`${msg.role}-${index}`} className={msg.role === 'user' ? style['ai-msg-user'] : style['ai-msg-assistant']}>
            <div className={style['ai-msg-bubble']}>
              {msg.role === 'assistant' ? (
                <div className={style['ai-msg-markdown']}>
                  <HtmlMarkdown>{msg.content || ''}</HtmlMarkdown>
                </div>
              ) : (
                <pre className={style['ai-msg-content']}>{msg.content}</pre>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className={style['ai-panel-footer']}>
        <Button type="primary" block icon={<ThunderboltOutlined />} disabled={loading || !messages.length} onClick={handleGenerate}>
          {formatMessage({ id: 'AiStartGenerate' })}
        </Button>
        <Space.Compact className={style['ai-input-row']}>
          <TextArea
            value={input}
            onChange={e => setInput(e.target.value)}
            autoSize={{ minRows: 2, maxRows: 4 }}
            disabled={loading}
            placeholder={formatMessage({ id: 'AiInputPlaceholder' })}
            onPressEnter={e => {
              if (!e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
          />
          <Button type="primary" icon={<SendOutlined />} loading={loading} onClick={handleSend}>
            {formatMessage({ id: 'AiSend' })}
          </Button>
        </Space.Compact>
      </div>
    </div>
  );
};

export default AiAssistPanel;
