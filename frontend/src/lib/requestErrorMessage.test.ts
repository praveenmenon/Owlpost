import { describe, expect, it } from 'vitest';
import { formatRequestError, stripIpcErrorWrapper } from './requestErrorMessage';

describe('stripIpcErrorWrapper', () => {
  it('removes Electron IPC prefix', () => {
    expect(stripIpcErrorWrapper("Error invoking remote method 'dh:request': Error: net::ERR_CONNECTION_REFUSED")).toBe(
      'net::ERR_CONNECTION_REFUSED',
    );
  });
});

describe('formatRequestError', () => {
  it('formats desktop connection refused with host hint', () => {
    expect(
      formatRequestError(
        "Error invoking remote method 'dh:request': Error: net::ERR_CONNECTION_REFUSED",
        'http://localhost:8000/payment-methods/pm_1',
      ),
    ).toBe('Connection refused — could not reach http://localhost:8000. Make sure the server is running.');
  });

  it('does not expose dh:request in output', () => {
    const msg = formatRequestError("Error invoking remote method 'dh:request': Error: net::ERR_CONNECTION_REFUSED");
    expect(msg).not.toMatch(/dh:request/i);
    expect(msg).toMatch(/connection refused/i);
  });
});
