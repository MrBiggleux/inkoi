import {
  AtSign,
  Calendar,
  CheckSquare,
  CircleDot,
  Hash,
  Link,
  Phone,
  Sigma,
  Tags,
  Text,
  Type,
  type LucideIcon,
} from "lucide-react";
import type { PropertyType } from "./model";

export const PROPERTY_ICONS: Record<PropertyType, LucideIcon> = {
  title: Type,
  text: Text,
  number: Hash,
  select: CircleDot,
  multiSelect: Tags,
  date: Calendar,
  checkbox: CheckSquare,
  url: Link,
  email: AtSign,
  phone: Phone,
  formula: Sigma,
};

export function PropertyIcon({ type, size = 13 }: { type: PropertyType; size?: number }) {
  const Icon = PROPERTY_ICONS[type];
  return <Icon size={size} className="prop-icon" />;
}
