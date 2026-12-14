import { useRef, useState } from 'react'
import { Activity, Boxes, ChevronsUpDown, Clock3, Database, Layers3, Link2, LogOut, Monitor, Moon, Network, PackageCheck, Plus, ShieldCheck, Sun } from 'lucide-react'
import { roleNames, useAuth, usePermission } from './Auth'
import { setTheme, useTheme } from '@/lib/theme'
import type { Theme } from '@/lib/theme'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarMenu,
  SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarRail, useSidebar,
} from '@/components/ui/sidebar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export const tabs = [
  { id: 'timeline', title: '이력 타임라인', icon: Activity },
  { id: 'sources', title: '데이터 원천', icon: Database },
  { id: 'explore', title: '자원 탐색', icon: Network },
  { id: 'objects', title: '객체 관리', icon: Boxes },
  { id: 'review', title: '검수 · 데이터셋', icon: PackageCheck },
  { id: 'mappings', title: '대상 매핑', icon: Link2 },
  { id: 'entities', title: '대상 타임라인 · 라벨', icon: Layers3 },
  { id: 'journal', title: '플랫폼 저널', icon: Clock3 },
] as const
export type Tab = typeof tabs[number]['id']

const themes = [
  { value: 'light', label: '라이트', icon: Sun },
  { value: 'dark', label: '다크', icon: Moon },
  { value: 'system', label: '시스템', icon: Monitor },
] as const satisfies readonly { value: Theme; label: string; icon: unknown }[]

type Project = { project_id: string; name: string }
type Props = {
  projects: Project[]; project: string; selectProject: (id: string) => void; createProject: () => void
  tab: Tab; selectTab: (tab: Tab) => void; sourceCount: number
  openAccess: () => void; logout: () => void
}

export default function AppSidebar({ projects, project, selectProject, createProject, tab, selectTab, sourceCount, openAccess, logout }: Props) {
  const { setOpenMobile } = useSidebar()
  return <Sidebar collapsible="icon">
    <SidebarHeader>
      <ProjectSwitcher projects={projects} project={project} select={selectProject} create={createProject} />
    </SidebarHeader>
    <SidebarContent>
      <SidebarGroup>
        <SidebarGroupLabel>작업 공간</SidebarGroupLabel>
        <nav aria-label="주 메뉴">
          <SidebarMenu>{tabs.map(item => <SidebarMenuItem key={item.id}>
            <SidebarMenuButton isActive={tab === item.id} aria-current={tab === item.id ? 'page' : undefined} tooltip={item.title} onClick={() => { selectTab(item.id); setOpenMobile(false) }}>
              <item.icon /><span>{item.title}</span>
            </SidebarMenuButton>
            {item.id === 'sources' && <SidebarMenuBadge>{sourceCount}</SidebarMenuBadge>}
          </SidebarMenuItem>)}</SidebarMenu>
        </nav>
      </SidebarGroup>
    </SidebarContent>
    <SidebarFooter>
      <NavUser project={project} openAccess={openAccess} logout={logout} />
    </SidebarFooter>
    <SidebarRail />
  </Sidebar>
}

function ProjectSwitcher({ projects, project, select, create }: { projects: Project[]; project: string; select: (id: string) => void; create: () => void }) {
  const { isMobile, state, setOpenMobile } = useSidebar()
  const current = projects.find(p => p.project_id === project)
  const name = useRef<HTMLSpanElement>(null), [tip, setTip] = useState(false)
  // The full name shows only when the sidebar is collapsed or the name is cut off with an ellipsis.
  const truncated = () => !!name.current && name.current.scrollWidth > name.current.clientWidth
  return <SidebarMenu><SidebarMenuItem>
    <DropdownMenu>
      <Tooltip open={tip} onOpenChange={open => setTip(open && !isMobile && (state === 'collapsed' || truncated()))}>
        {/* The menu trigger wraps the tooltip trigger so the menu's data-state="open" wins on the button. */}
        <DropdownMenuTrigger asChild>
          <TooltipTrigger asChild>
            <SidebarMenuButton size="lg" aria-label="프로젝트 선택" className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground">
              <span className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary font-semibold text-sidebar-primary-foreground">{current ? current.name.slice(0, 1) : <Layers3 className="size-4" />}</span>
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span ref={name} className="truncate font-medium">{current?.name || '프로젝트 선택'}</span>
                <span className="truncate text-xs text-muted-foreground">WiseChronicle</span>
              </span>
              <ChevronsUpDown className="ml-auto" />
            </SidebarMenuButton>
          </TooltipTrigger>
        </DropdownMenuTrigger>
        <TooltipContent side="right">{current?.name || '프로젝트 선택'}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) min-w-56" align="start" side={isMobile ? 'bottom' : 'right'} sideOffset={4}>
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">프로젝트</DropdownMenuLabel>
        {projects.map(p => <DropdownMenuCheckboxItem key={p.project_id} checked={p.project_id === project} onSelect={() => { select(p.project_id); setOpenMobile(false) }}>
          <span className="truncate">{p.name}</span>
        </DropdownMenuCheckboxItem>)}
        {projects.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={() => { setOpenMobile(false); create() }}><Plus />프로젝트 만들기</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </SidebarMenuItem></SidebarMenu>
}

function NavUser({ project, openAccess, logout }: { project: string; openAccess: () => void; logout: () => void }) {
  const { isMobile, setOpenMobile } = useSidebar()
  const { user } = useAuth(), { role } = usePermission(project)
  const theme = useTheme()
  const initials = user.displayName.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0].toUpperCase()).join('')
  const roleName = roleNames[role] || '프로젝트를 선택하세요'
  const identity = <>
    <Avatar className="rounded-lg" aria-hidden><AvatarFallback className="rounded-lg">{initials}</AvatarFallback></Avatar>
    <span className="grid min-w-0 flex-1 text-left leading-tight">
      <span className="truncate font-medium">{user.displayName}</span>
      <span className="truncate text-xs text-muted-foreground">{roleName}</span>
    </span>
  </>
  return <SidebarMenu><SidebarMenuItem>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton size="lg" tooltip={user.displayName} className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground">
          {identity}<ChevronsUpDown className="ml-auto" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) min-w-56" align="end" side={isMobile ? 'bottom' : 'right'} sideOffset={4}>
        <DropdownMenuLabel className="flex items-center gap-2 font-normal">{identity}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => { setOpenMobile(false); openAccess() }}><ShieldCheck />계정·권한</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">테마</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={value => setTheme(value as Theme)}>
          {themes.map(item => <DropdownMenuRadioItem key={item.value} value={item.value}><item.icon />{item.label}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={logout}><LogOut />로그아웃</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </SidebarMenuItem></SidebarMenu>
}
