export function requireSelectedWindow(form: FormData) {
  // SlotPicker keeps its postal input mounted when all required radios disappear.
  if (!form.has('slotPostalCode')) return
  const values = form.getAll('window')
  const parts = values.length === 1 && typeof values[0] === 'string' ? values[0].split('|') : []
  if (parts.length !== 2 || parts.some(part => !part.trim())) {
    throw new Error('Check your postal code and select an available time before submitting.')
  }
}
