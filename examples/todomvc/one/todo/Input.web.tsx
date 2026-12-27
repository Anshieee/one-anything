type Props = {
  label: string
  placeholder?: string
  defaultValue?: string
  editing?: boolean
  onSubmit: (value: string) => void
  onBlur?: (value: string) => void
}

export function Input({ label, placeholder, defaultValue, editing = false, onSubmit, onBlur }: Props) {
  return (
    <input
      className={editing ? 'edit' : 'new-todo'}
      type="text"
      autoFocus
      aria-label={label}
      placeholder={placeholder}
      defaultValue={defaultValue}
      onBlur={(event) => onBlur?.(event.currentTarget.value.trim())}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        const value = event.currentTarget.value.trim()
        if (!editing && !value) return
        onSubmit(value)
        if (!editing) event.currentTarget.value = ''
      }}
    />
  )
}
