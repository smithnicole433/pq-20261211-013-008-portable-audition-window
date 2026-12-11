export function node(tag, config, ...children) {
  const item = document.createElement(tag);
  for (const [name, value] of Object.entries(config)) {
    if (value !== false && value !== undefined) item.setAttribute(name, value === true ? '' : value);
  }
  item.append(...children);
  return item;
}

export const block = (config, ...children) => node('div', config, ...children);
export const paragraph = (message, attributes = {}) => node('p', attributes, message);
export const h3 = title => node('h3', {}, title);

export function action(label, callback, attributes = {}) {
  const item = node('button', {type: 'button', ...attributes}, label);
  item.addEventListener('click', callback);
  return item;
}

export function formSubmit(form, submit) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const trigger = form.querySelector('[type="submit"]');
    trigger.disabled = true;
    try {
      await submit();
    } finally {
      trigger.disabled = false;
    }
  });
  return form;
}

export function duration(frames, rate) {
  return (frames / rate).toFixed(2) + ' 秒';
}

export function mixSummary(plan) {
  const report = plan.signal;
  const peak = '左 ' + report.peaks[0].toFixed(3) + ' / 右 ' + report.peaks[1].toFixed(3);
  return paragraph(peak + ' · ' + (report.safe ? '安全线内' :
    '超出安全线，首次在 ' + duration(report.firstBreach, plan.sampleRate)), {
    class: 'signal', 'data-warning': String(!report.safe), 'data-signal': true,
  });
}
