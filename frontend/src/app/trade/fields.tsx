interface ChoiceProps<T extends string> {
  label: string
  value: T
  options: [T, string][]
  onChange: (value: T) => void
}

export function Choice<T extends string>({ label, value, options, onChange }: ChoiceProps<T>) {
  return (
    <fieldset class="choice">
      <legend>{label}</legend>
      {options.map(([option, name]) => (
        <label key={option}>
          <input type="radio" name={label} checked={option === value} onChange={() => onChange(option)} />
          <span>{name}</span>
        </label>
      ))}
    </fieldset>
  )
}

interface PickProps {
  label: string
  value: number
  choices: readonly number[]
  unit: string
  onChange: (value: number) => void
}

export function Pick({ label, value, choices, unit, onChange }: PickProps) {
  return (
    <select aria-label={label} value={value} onChange={({ currentTarget }) => onChange(Number(currentTarget.value))}>
      {choices.map((choice) => (
        <option key={choice} value={choice}>
          {choice}
          {unit}
        </option>
      ))}
    </select>
  )
}

/** Zero stands for never. */
export function PercentPick({ value, choices, sign, onChange }: { value: number; choices: readonly number[]; sign: string; onChange: (value: number) => void }) {
  return (
    <select value={value} onChange={({ currentTarget }) => onChange(Number(currentTarget.value))}>
      {choices.map((choice) => (
        <option key={choice} value={choice}>
          {choice ? `at ${sign}${choice}%` : 'never'}
        </option>
      ))}
    </select>
  )
}
