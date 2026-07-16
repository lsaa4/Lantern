import { createContext, useContext } from 'react';

export interface SidebarContextValue {
  collapsed: boolean;
  sidebarWidth: number;
}

export const SidebarContext = createContext<SidebarContextValue>({
  collapsed: false,
  sidebarWidth: 240,
});

export function useSidebar() {
  return useContext(SidebarContext);
}
