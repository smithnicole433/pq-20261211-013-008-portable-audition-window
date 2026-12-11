export class Invalid extends Error {
  constructor(code, message, status = 422) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function check(value, code, message, status) {
  if (!value) throw new Invalid(code, message, status);
}

export function whole(value, min, max, field) {
  check(Number.isSafeInteger(value) && value >= min && value <= max, 'bad_input', field + '超出范围');
  return value;
}

export function plain(value, size, field) {
  check(typeof value === 'string', 'bad_input', '需要填写' + field);
  const safe = value.trim();
  check(safe.length > 0 && safe.length <= size && !/[\u0000-\u001f]/u.test(safe),
    'bad_input', field + '格式不正确');
  return safe;
}

export function checkedPeak(value) {
  check(typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 2,
    'bad_input', '试听峰值不在可用范围');
  return value;
}
