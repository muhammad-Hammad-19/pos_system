import {
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  FileText,
  HandCoins,
  Home,
  Landmark,
  LogOut,
  Network,
  Package,
  Receipt,
  RotateCcw,
  Scale,
  Settings,
  ShoppingCart,
  TrendingUp,
  Truck,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';

export interface RouteIconProps {
  name: string;
  className?: string;
}

export function RouteIcon({ name, className = 'h-[18px] w-[18px]' }: RouteIconProps) {
  switch (name) {
    case 'home':
      return <Home className={className} strokeWidth={1.75} />;
    case 'settings':
      return <Settings className={className} strokeWidth={1.75} />;
    case 'truck':
      return <Truck className={className} strokeWidth={1.75} />;
    case 'shoppingCart':
      return <ShoppingCart className={className} strokeWidth={1.75} />;
    case 'arrowLeftRight':
      return <ArrowLeftRight className={className} strokeWidth={1.75} />;
    case 'landmark':
      return <Landmark className={className} strokeWidth={1.75} />;
    case 'barChart3':
      return <BarChart3 className={className} strokeWidth={1.75} />;
    case 'wrench':
      return <Wrench className={className} strokeWidth={1.75} />;
    case 'package':
      return <Package className={className} strokeWidth={1.75} />;
    case 'receipt':
      return <Receipt className={className} strokeWidth={1.75} />;
    case 'fileText':
      return <FileText className={className} strokeWidth={1.75} />;
    case 'trendingUp':
      return <TrendingUp className={className} strokeWidth={1.75} />;
    case 'rotateCcw':
      return <RotateCcw className={className} strokeWidth={1.75} />;
    case 'scale':
      return <Scale className={className} strokeWidth={1.75} />;
    case 'wallet':
      return <Wallet className={className} strokeWidth={1.75} />;
    case 'bookOpen':
      return <BookOpen className={className} strokeWidth={1.75} />;
    case 'handCoins':
      return <HandCoins className={className} strokeWidth={1.75} />;
    case 'network':
      return <Network className={className} strokeWidth={1.75} />;
    case 'users':
      return <Users className={className} strokeWidth={1.75} />;
    case 'logout':
      return <LogOut className={className} strokeWidth={1.75} />;
    default:
      return <FileText className={className} strokeWidth={1.75} />;
  }
}
