import {
  AppWindow, Box, Building2, Cloud, Cpu, Database, FileText, Globe, Layers, Monitor, Network, Package, Server, Shield, Users, Workflow,
  type LucideIcon,
} from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  app: AppWindow, box: Box, building: Building2, cloud: Cloud, cpu: Cpu, database: Database, file: FileText, globe: Globe,
  layers: Layers, monitor: Monitor, network: Network, package: Package, server: Server, shield: Shield, users: Users, workflow: Workflow,
};

/** Unknown names fall back to a box, because icon names are free text in the metamodel. */
export const iconFor = (name: string): LucideIcon => (Object.hasOwn(ICONS, name) ? ICONS[name]! : Box);
