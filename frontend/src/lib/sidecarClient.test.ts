import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { sidecarDecode, sidecarEncode, sidecarFetch, SidecarClientError } from './sidecarClient';

describe('sidecarClient', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sidecarFetch throws when base is empty', async () => {
    await expect(sidecarFetch('', '/v1/health')).rejects.toBeInstanceOf(SidecarClientError);
  });

  it('sidecarEncode posts to /v1/encode', async () => {
    const mockFetch = vi.mocked(fetch);
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ contentType: 'application/x-protobuf', bodyBase64: 'abc' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const res = await sidecarEncode('http://127.0.0.1:9999', {
      messageType: 'demo.v1.Sample',
      fields: [{ path: 'id', value: '1' }],
    });

    expect(res.bodyBase64).toBe('abc');
    expect(mockFetch).toHaveBeenCalledWith(
      'http://127.0.0.1:9999/v1/encode',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('sidecarDecode posts to /v1/decode', async () => {
    const mockFetch = vi.mocked(fetch);
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ decoded: '{"id":"1"}' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const res = await sidecarDecode('http://127.0.0.1:9999', {
      responseType: 'demo.v1.Sample',
      status: 200,
      bodyBase64: 'abc',
    });

    expect(res.decoded).toContain('"id"');
    expect(mockFetch).toHaveBeenCalledWith(
      'http://127.0.0.1:9999/v1/decode',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('sidecarFetch surfaces HTTP errors', async () => {
    const mockFetch = vi.mocked(fetch);
    mockFetch.mockResolvedValueOnce(new Response('no protos loaded', { status: 400 }));

    await expect(sidecarFetch('http://127.0.0.1:1', '/v1/encode', { method: 'POST', body: '{}' }))
      .rejects.toMatchObject({ status: 400 });
  });

  it('sidecarEncode attaches structured protobuf error metadata on HTTP 400', async () => {
    const mockFetch = vi.mocked(fetch);
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          contentType: 'application/x-protobuf',
          bodyBase64: 'encoded-error',
          isError: true,
          decoded: '{"message":"bad field","code":"VALIDATION_ERROR"}',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await expect(
      sidecarEncode('http://127.0.0.1:9999', {
        messageType: 'demo.v1.Sample',
        fields: [{ path: 'id', value: '1' }],
        errorResponseType: 'demo.v1.ErrorResponse',
      }),
    ).rejects.toMatchObject({
      status: 400,
      isErrorResponse: true,
      decodedError: '{"message":"bad field","code":"VALIDATION_ERROR"}',
      errorBodyBase64: 'encoded-error',
    });
  });
});
