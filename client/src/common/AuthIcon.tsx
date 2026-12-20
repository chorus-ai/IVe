import type { IconType } from 'react-icons'
import { MdOutlineSecurity } from 'react-icons/md'
import { FaGithub } from 'react-icons/fa'
import { PiGoogleLogo, PiWindowsLogo } from 'react-icons/pi'

// Sign-in method → icon. `emory` is the Azure (Microsoft) login; a password
// login and anything unknown get the security shield.
const LOGIN_ICONS: Record<string, IconType> = {
  local: MdOutlineSecurity,
  github: FaGithub,
  google: PiGoogleLogo,
  emory: PiWindowsLogo,
  azure: PiWindowsLogo,
}

/** The icon for how a user signs in (local, GitHub, Google, Microsoft). Decorative — pair it with the text. */
export default function AuthIcon({ loginType, size = 16 }: { loginType?: string | null; size?: number }) {
  const Icon = LOGIN_ICONS[loginType?.toLowerCase() ?? ''] ?? MdOutlineSecurity
  return <Icon size={size} aria-hidden />
}
