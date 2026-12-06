/** Cookie that remembers whether the activity rail is shown on wide screens ("0" = hidden). */
export const RAIL_COOKIE = 'cs_admin_rail'

/** Cookie that remembers whether the desktop sidebar is collapsed to icons ("1" = collapsed). */
export const NAV_COOKIE = 'cs_admin_nav'

/** Cookie that remembers the admin colour theme (light unless it says dark). */
export const THEME_COOKIE = 'cs_admin_theme'
export type AdminTheme = 'dark' | 'light'
