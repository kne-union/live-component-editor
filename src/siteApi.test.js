import {
  mergeCapabilities,
  normalizeSite,
  probeSiteConnection,
  resolveSiteCapabilities,
  resolveSignatureHeaders,
  writeUserSites
} from './siteApi';

describe('siteApi capabilities and signature header injection', () => {
  test('normalizeSite strips credentials and keeps capabilities', () => {
    const site = normalizeSite({
      host: ' https://example.com/api/v1/live-components-site/ABC ',
      name: 'Demo',
      appId: '123',
      secretKey: 'should-not-persist',
      auth: { appId: '123', secretKey: 'should-not-persist' },
      capabilities: { ai: true, contentShare: false }
    });
    expect(site).toEqual({
      host: 'https://example.com/api/v1/live-components-site/ABC',
      name: 'Demo',
      capabilities: { ai: true, contentShare: false }
    });
  });

  test('writeUserSites never persists credentials', () => {
    window.localStorage.clear();
    writeUserSites([{ host: 'https://a.com', name: 'A', secretKey: 'top-secret' }]);
    expect(window.localStorage.getItem('live-component-editor:user-sites')).not.toContain('top-secret');
  });

  test('resolveSiteCapabilities merges info capabilities and legacy aiEnabled', () => {
    expect(resolveSiteCapabilities({ capabilities: { ai: true, history: true } }, { aiEnabled: false })).toEqual({
      ai: false,
      history: true
    });
    expect(mergeCapabilities({ ai: true }, { ai: false, fileWrite: true })).toEqual({ ai: false, fileWrite: true });
  });

  test('resolveSignatureHeaders supports host callback and static headers', async () => {
    const headers = { 'x-openapi-appid': '1' };
    expect(await resolveSignatureHeaders(host => ({ ...headers, host }), 'https://a.com')).toEqual({
      'x-openapi-appid': '1',
      host: 'https://a.com'
    });
    expect(await resolveSignatureHeaders(headers, 'https://a.com')).toEqual(headers);
    expect(await resolveSignatureHeaders(null, 'https://a.com')).toEqual({});
  });

  test('probeSiteConnection returns capabilities and classifies auth failures', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn(async url => {
      if (String(url).endsWith('/info')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ data: { aiEnabled: true, capabilities: { ai: true, contentShare: true } } })
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [{ id: '1', name: 'a.jsx', type: 'file', permission: 'rw' }] })
      };
    });
    const result = await probeSiteConnection('https://a.com', { 'x-openapi-appid': '1' });
    expect(result.ok).toBe(true);
    expect(result.capabilities.ai).toBe(true);
    expect(result.capabilities.fileWrite).toBe(true);
    expect(global.fetch.mock.calls[0][1].headers['x-openapi-appid']).toBe('1');

    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ message: 'Signature expired' })
    }));
    const failed = await probeSiteConnection('https://a.com');
    expect(failed.ok).toBe(false);
    expect(failed.reason).toBe('unauthorized');
    global.fetch = originalFetch;
  });
});
