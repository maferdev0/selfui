import { useT } from '../i18n'
import { Choice } from './Field'

/** «Sitio en construcción» encendido o apagado: el mismo control en Ajustes y al publicar. */
export function ConstructionChoice({ value, onChange, name }: { value: boolean; onChange: (on: boolean) => void; name: string }) {
  const t = useT()
  return (
    <Choice<'on' | 'off'>
      legend={t('construction.mode')}
      name={name}
      value={value ? 'on' : 'off'}
      onChange={(v) => onChange(v === 'on')}
      options={[
        { value: 'on', label: t('construction.on') },
        { value: 'off', label: t('construction.off') },
      ]}
    />
  )
}
