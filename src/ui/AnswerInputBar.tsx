import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { answerInput } from './answerInput';

export function AnswerInputBar(): JSX.Element | null {
  const request = useSyncExternalStore(answerInput.subscribe, answerInput.getSnapshot);
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setValue(request?.value ?? '');
    if (!request) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [request?.id]);

  useEffect(() => {
    if (request && request.value !== value) setValue(request.value);
  }, [request?.value]);

  if (!request) return null;

  const change = (next: string) => {
    setValue(next);
    request.onChange(next);
  };

  return (
    <form
      className="answer-bar"
      onSubmit={(event) => {
        event.preventDefault();
        request.onSubmit(value);
      }}
    >
      <label htmlFor="answer-entry">{request.label}</label>
      <input
        ref={inputRef}
        id="answer-entry"
        value={value}
        placeholder={request.placeholder ?? '在这里输入答案'}
        inputMode={request.inputMode ?? 'text'}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        onChange={(event) => change(event.target.value)}
      />
      <button type="submit" className="primary">提交</button>
      {request.onCancel ? (
        <button
          type="button"
          onClick={() => {
            answerInput.close(request.id);
            request.onCancel?.();
          }}
        >
          取消
        </button>
      ) : null}
    </form>
  );
}
