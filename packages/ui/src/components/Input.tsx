import { type InputHTMLAttributes, type ReactNode, useId } from 'react';
import { errorText, input, inputContainer, label, validationState, wrapper } from './Input.css.js';

interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'prefix' | 'suffix'> {
  label?: string;
  error?: string;
  prefix?: ReactNode;
  suffix?: ReactNode;
  validation?: 'default' | 'error' | 'success';
}

export function Input({
  label: labelText,
  error,
  prefix,
  suffix,
  validation = 'default',
  className = '',
  ...props
}: InputProps) {
  const generatedId = useId();
  const inputId = props.id ?? `input-${generatedId}`;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [props['aria-describedby'], errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={`${wrapper} ${className}`}>
      {labelText && (
        <label className={label} htmlFor={inputId}>
          {labelText}
        </label>
      )}
      <div className={`${inputContainer} ${validationState[validation]}`}>
        {prefix}
        <input
          className={input}
          {...props}
          id={inputId}
          aria-describedby={describedBy}
          aria-invalid={error ? true : props['aria-invalid']}
        />
        {suffix}
      </div>
      {error && (
        <span id={errorId} className={errorText}>
          {error}
        </span>
      )}
    </div>
  );
}
