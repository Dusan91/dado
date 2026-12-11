let pendingChanges = 0

export function beginAppChange() {
  pendingChanges += 1
  return () => { pendingChanges -= 1 }
}

export function hasPendingAppChanges() {
  if (pendingChanges > 0 || document.querySelector('[data-app-refresh-blocked]')) return true

  const fields = document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    'form input:not([type="hidden"], [readonly], [type="submit"], [type="reset"], [type="button"], [type="image"]), form select, form textarea:not([readonly])',
  )
  return Array.from(fields).some((field) => {
    // Controlled fields are compared against saved state by their owner.
    if (field.closest('[data-app-refresh-managed]')) return false
    if ('options' in field) {
      const options = Array.from(field.options)
      if (field.multiple) return options.some((option) => option.selected !== option.defaultSelected)
      const defaultOption = options.findLast((option) => option.defaultSelected)
        ?? (field.size <= 1 ? options.find((option) => !option.matches(':disabled')) : undefined)
      return field.selectedIndex !== (defaultOption?.index ?? -1)
    }
    if (field.type === 'checkbox' || field.type === 'radio') {
      const input = field as HTMLInputElement
      return input.checked !== input.defaultChecked
    }
    return field.validity.badInput || field.value !== field.defaultValue
  })
}
