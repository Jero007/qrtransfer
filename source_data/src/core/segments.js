// Users see one-based numbers. The protocol and completion bitmap use zero-based blocks.
export function parseSegments(text, total) {
  const input = text
    .trim()
    .replace(/[０-９]/g, (digit) => String(digit.charCodeAt(0) - 0xff10))
    .replace(/\s*[-－–—]\s*/g, '-')
  if (!input) throw Error('请输入要播放的段号。')
  const ranges = input.split(/\s*[,，、;；]\s*|\s+/).map((part) => {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part)
    if (!match) throw Error('请用逗号分隔段号，连续段用短横线连接。')
    const start = Number(match[1])
    const end = Number(match[2] ?? match[1])
    if (start < 1 || end > total || start > total || end < 1)
      throw Error(`段号应在 1 到 ${total} 之间。`)
    if (end < start) throw Error('请把较小的段号写在短横线前。')
    return [start - 1, end]
  })
  // Expand each block only once, even with overlapping ranges.
  const selected = []
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    const first = Math.max(start, (selected.at(-1) ?? -1) + 1)
    for (let b = first; b < end; b++) selected.push(b)
  }
  return selected
}

export function formatSegments(selected) {
  const ranges = []
  for (let i = 0; i < selected.length; i++) {
    const first = selected[i]
    while (selected[i + 1] === selected[i] + 1) i++
    ranges.push(first === selected[i] ? String(first + 1) : `${first + 1}-${selected[i] + 1}`)
  }
  return ranges.join(', ')
}

export function missingSegments(complete) {
  const missing = []
  for (let b = 0; b < complete.length; b++) if (!complete[b]) missing.push(b)
  return formatSegments(missing)
}
