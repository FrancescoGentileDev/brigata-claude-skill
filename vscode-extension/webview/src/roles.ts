// Ruoli della brigata: prefisso dell'etichetta dell'agente (es. "commis:test") -> nome, mestiere, colore.
export type Role = { name: string; job: string; hue: number; initials: string }

const R = (name: string, job: string, hue: number, initials: string): Role => ({ name, job, hue, initials })

const ROLES: Record<string, Role> = {
  chef: R('Chef', 'orchestra e integra', 45, 'CH'),
  'sous-chef': R('Sous-chef', 'piano, integrazione, root cause', 270, 'SC'),
  communard: R('Communard', 'prepara il contesto per tutti', 175, 'CO'),
  commis: R('Commis', 'cerca, legge, lancia i test', 215, 'CM'),
  partie: R('Chef de partie', 'implementa un gruppo', 200, 'CP'),
  boucher: R('Boucher', 'fondamenta: entity, DTO, schema', 15, 'BO'),
  poissonnier: R('Poissonnier', 'schema e migrazioni dati', 190, 'PO'),
  saucier: R('Saucier', 'eventi, code, workflow', 28, 'SA'),
  patissier: R('Pâtissier', 'frontend', 320, 'PA'),
  passe: R('Passe', 'review e giudizio finale', 48, 'PS'),
  tournant: R('Tournant', 'recupera un gruppo rosso', 0, 'TO'),
  plongeur: R('Plongeur', 'pulizia worktree e branch', 230, 'PL'),
  'garde-manger': R('Garde manger', 'bozze di conoscenza', 140, 'GM'),
  revisore: R('Revisore', 'revisione a freddo', 290, 'RV'),
}

const ALIASES: Record<string, string> = {
  souschef: 'sous-chef',
  'chef-de-partie': 'partie',
  gardemanger: 'garde-manger',
  'garde_manger': 'garde-manger',
  pâtissier: 'patissier',
  revisione: 'revisore',
  review: 'passe',
}

export function roleOf(label: string): { role: Role; subject: string } {
  const [head, ...rest] = label.split(':')
  const k0 = head.trim().toLowerCase().replace(/\s+/g, '-')
  const k = ALIASES[k0] ?? k0
  const role = ROLES[k] ?? R(head.trim() || 'Agente', '', 250, (head.trim().slice(0, 2) || 'AG').toUpperCase())
  return { role, subject: rest.join(' · ').trim() }
}
