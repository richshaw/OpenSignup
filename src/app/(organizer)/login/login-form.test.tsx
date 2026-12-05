// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getTestTranslator } from '@/i18n/testing/translator';
import { LoginForm, type CodeActionResult, type LoginActionResult } from './login-form';
import { loginFormText } from './login-text';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));

// The form holds its loading state for at least half a second.
const SETTLED = { timeout: 2000 };

function renderForm(
  result: LoginActionResult | ((formData: FormData) => LoginActionResult),
  redeemResult: CodeActionResult = { ok: false, reason: 'wrong' },
) {
  const action = vi.fn(async (formData: FormData) =>
    typeof result === 'function' ? result(formData) : result,
  );
  const redeem = vi.fn(async (_formData: FormData) => redeemResult);
  render(
    <LoginForm
      action={action}
      redeem={redeem}
      callbackUrl="/app"
      text={loginFormText(getTestTranslator('auth'))}
    />,
  );
  return {
    action,
    redeem,
    email: screen.getByLabelText('Email'),
    send: screen.getByRole('button', { name: 'Send magic link' }),
  };
}

function sentAddresses(action: ReturnType<typeof renderForm>['action']) {
  return action.mock.calls.map(([formData]) => formData.get('email'));
}

/**
 * The suggested address's button, which holds the end of the question too
 * ("pat@gmail.com?"; jsdom puts a space between the two).
 */
const SUGGESTION = /^pat@gmail\.com\b/;

/** Whether each request was sent as typed, past the question. */
function sentAsTyped(action: ReturnType<typeof renderForm>['action']) {
  return action.mock.calls.map(([formData]) => formData.get('asTyped') === '1');
}

/**
 * Answers as the page does for pat@gmial.com: asks whether pat@gmail.com was
 * meant, unless it's sent as typed. Sends to any other address.
 */
function askingAboutGmial(formData: FormData): LoginActionResult {
  const email = String(formData.get('email'));
  return email === 'pat@gmial.com' && formData.get('asTyped') !== '1'
    ? { ok: false, reason: 'did_you_mean', suggestion: 'pat@gmail.com' }
    : { ok: true, email };
}

describe('<LoginForm />', () => {
  it('keeps the address after the rate limit and ignores a resubmit until it is edited', async () => {
    const { action, email, send } = renderForm({ ok: false, reason: 'rate_limited' });
    fireEvent.change(email, { target: { value: 'pat@example.com' } });
    fireEvent.click(send);

    expect(await screen.findByRole('alert', {}, SETTLED)).toHaveTextContent(
      'Too many sign-in requests',
    );
    expect(email).toHaveValue('pat@example.com');
    expect(email).toBeEnabled();
    expect(send).toHaveAttribute('aria-disabled', 'true');

    // Each request is charged to the IP first, so a second click sends nothing.
    await act(async () => {
      fireEvent.click(send);
    });
    expect(action).toHaveBeenCalledTimes(1);
    expect(email).toHaveValue('pat@example.com');

    fireEvent.change(email, { target: { value: 'pat@example.org' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(send).toHaveAttribute('aria-disabled', 'false');
    fireEvent.click(send);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect(sentAddresses(action)).toEqual(['pat@example.com', 'pat@example.org']);
  });

  // Disabled, the box would drop the focus of someone who pressed Enter in
  // it, and the answer would find them nowhere.
  it('keeps the box focusable while the request is out', async () => {
    const { email, send } = renderForm({ ok: false, reason: 'send_failed' });
    fireEvent.change(email, { target: { value: 'pat@example.com' } });
    fireEvent.click(send);
    await waitFor(() => expect(send).toHaveAttribute('data-state', 'loading'));
    expect(email).toBeEnabled();
    expect(email).toHaveAttribute('readonly');
    await screen.findByRole('alert', {}, SETTLED);
    expect(email).not.toHaveAttribute('readonly');
  });

  it('keeps the address when the link could not be sent', async () => {
    const { email, send } = renderForm({ ok: false, reason: 'send_failed' });
    fireEvent.change(email, { target: { value: 'pat@example.com' } });
    fireEvent.click(send);

    expect(await screen.findByRole('alert', {}, SETTLED)).toHaveTextContent("Couldn't send");
    expect(email).toHaveValue('pat@example.com');
    expect(send).toHaveAttribute('aria-disabled', 'false');
  });

  it('clears the error once the address is edited', async () => {
    const { email, send } = renderForm({ ok: false, reason: 'invalid_email' });
    fireEvent.change(email, { target: { value: 'pat@example' } });
    fireEvent.click(send);
    await screen.findByRole('alert', {}, SETTLED);

    fireEvent.change(email, { target: { value: 'pat@example.com' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(email).toHaveValue('pat@example.com');
  });

  // Typed before the page hydrated, or put back by the browser: the box has
  // text that no change event told React about.
  it('keeps an address React never saw typed', async () => {
    const { action, email, send } = renderForm({ ok: false, reason: 'send_failed' });
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setValue?.call(email, 'pat@example.com');
    fireEvent.click(send);

    await screen.findByRole('alert', {}, SETTLED);
    expect(sentAddresses(action)).toEqual(['pat@example.com']);
    expect(email).toHaveValue('pat@example.com');
  });

  it('empties the box once a link is sent', async () => {
    const { email, send } = renderForm({ ok: true, email: 'pat@example.com' });
    fireEvent.change(email, { target: { value: 'pat@example.com' } });
    fireEvent.click(send);

    expect(await screen.findByText(/Link sent to/, {}, SETTLED)).toHaveTextContent(
      'pat@example.com',
    );
    expect(email).toHaveValue('');
  });

  it('keeps a wrong code in the box so one digit can be fixed', async () => {
    const { email, send, redeem } = renderForm({ ok: true, email: 'pat@example.com' });
    fireEvent.change(email, { target: { value: 'pat@example.com' } });
    fireEvent.click(send);
    const code = await screen.findByPlaceholderText('123456', {}, SETTLED);

    fireEvent.change(code, { target: { value: '123465' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with code' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not right.');
    expect(redeem).toHaveBeenCalledOnce();
    expect(code).toHaveValue('123465');
  });

  describe('when the address looks mistyped', () => {
    /** The form with pat@gmial.com sent, once its question is showing. */
    async function asked(answer = askingAboutGmial) {
      const form = renderForm(answer);
      fireEvent.change(form.email, { target: { value: 'pat@gmial.com' } });
      form.email.focus();
      fireEvent.click(form.send);
      const question = await screen.findByText(/Did you mean/, {}, SETTLED);
      return { ...form, question };
    }

    it('asks, without calling it an error or moving the focus', async () => {
      const { action, email, send, question } = await asked();
      expect(question).toHaveTextContent('Did you mean pat@gmail.com?No, send it to pat@gmial.com');
      expect(question).toHaveAttribute('aria-live', 'polite');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(send).toHaveAttribute('data-state', 'suggest');
      expect(send).toHaveClass('bg-brand');
      expect(send).not.toHaveClass('bg-danger');
      expect(send).toHaveAttribute('aria-disabled', 'false');
      expect(email).toHaveFocus();
      expect(email).toHaveValue('pat@gmial.com');
      expect(action).toHaveBeenCalledOnce();
    });

    it('sends to the suggested address when it’s pressed', async () => {
      const { action, email, send } = await asked();
      fireEvent.click(screen.getByRole('button', { name: SUGGESTION }));
      // The button pressed goes with the question; the main one says how it went.
      expect(send).toHaveFocus();
      expect(await screen.findByText(/Link sent to/, {}, SETTLED)).toHaveTextContent(
        'pat@gmail.com',
      );
      expect(sentAddresses(action)).toEqual(['pat@gmial.com', 'pat@gmail.com']);
      expect(email).toHaveValue('');
    });

    // Set by the press itself, not by the request, so the box never shows
    // the mistyped address while the link is on its way.
    it('puts the suggested address in the box as soon as it’s pressed', async () => {
      const { email, send } = await asked();
      fireEvent.click(screen.getByRole('button', { name: SUGGESTION }));
      await waitFor(() => expect(send).toHaveAttribute('data-state', 'loading'));
      expect(email).toHaveValue('pat@gmail.com');
    });

    it('sends to the address as typed when they say no', async () => {
      const { action, send } = await asked();
      fireEvent.click(screen.getByRole('button', { name: 'No, send it to pat@gmial.com' }));
      expect(send).toHaveFocus();
      expect(await screen.findByText(/Link sent to/, {}, SETTLED)).toHaveTextContent(
        'pat@gmial.com',
      );
      expect(sentAddresses(action)).toEqual(['pat@gmial.com', 'pat@gmial.com']);
      expect(sentAsTyped(action)).toEqual([false, true]);
    });

    it('sends as typed when the same address is sent again', async () => {
      const { action, send } = await asked();
      fireEvent.click(send);
      expect(await screen.findByText(/Link sent to/, {}, SETTLED)).toHaveTextContent(
        'pat@gmial.com',
      );
      expect(sentAsTyped(action)).toEqual([false, true]);
    });

    it('remembers the answer when the send then fails', async () => {
      let fail = true;
      const { action, send } = await asked((formData) => {
        if (formData.get('asTyped') === '1' && fail) {
          fail = false;
          return { ok: false, reason: 'send_failed' };
        }
        return askingAboutGmial(formData);
      });
      fireEvent.click(screen.getByRole('button', { name: 'No, send it to pat@gmial.com' }));
      expect(await screen.findByRole('alert', {}, SETTLED)).toHaveTextContent("Couldn't send");
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      fireEvent.click(send);
      expect(await screen.findByText(/Link sent to/, {}, SETTLED)).toHaveTextContent(
        'pat@gmial.com',
      );
      expect(sentAsTyped(action)).toEqual([false, true, true]);
    });

    it('drops the question once the address is edited', async () => {
      const { action, email, send } = await asked();
      fireEvent.change(email, { target: { value: 'pat@gmail.com' } });
      expect(screen.queryByText(/Did you mean/)).not.toBeInTheDocument();
      expect(send).toHaveAttribute('data-state', 'idle');
      fireEvent.click(send);
      await screen.findByText(/Link sent to/, {}, SETTLED);
      expect(sentAddresses(action)).toEqual(['pat@gmial.com', 'pat@gmail.com']);
      expect(sentAsTyped(action)).toEqual([false, false]);
    });

    it('still locks the button once rate-limited after the question', async () => {
      const { action, email, send } = await asked((formData) =>
        formData.get('asTyped') === '1'
          ? { ok: false, reason: 'rate_limited' }
          : askingAboutGmial(formData),
      );
      fireEvent.click(screen.getByRole('button', { name: 'No, send it to pat@gmial.com' }));
      expect(await screen.findByRole('alert', {}, SETTLED)).toHaveTextContent(
        'Too many sign-in requests',
      );
      expect(send).toHaveAttribute('aria-disabled', 'true');
      await act(async () => {
        fireEvent.click(send);
      });
      expect(action).toHaveBeenCalledTimes(2);

      fireEvent.change(email, { target: { value: 'pat@example.com' } });
      expect(send).toHaveAttribute('aria-disabled', 'false');
    });
  });
});
