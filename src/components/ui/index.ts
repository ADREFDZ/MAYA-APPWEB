export { cn } from "./cn";
export { Button, ButtonLink, buttonClasses } from "./button";
export {
  Checkbox,
  Field,
  FieldError,
  Input,
  Label,
  SearchInput,
  Select,
  Textarea,
} from "./form";
export { PasswordInput } from "./password-input";
export { SubmitButton } from "./submit-button";
export {
  Alert,
  Badge,
  Card,
  DataList,
  InfoHint,
  PageHeader,
  Panel,
  PanelHeader,
} from "./surface";
export { EmptyRow, Table, TD, TH, THead, TR } from "./table";
export { MayaLogo } from "./logo";

// Componentes interactivos propios (cliente). Animaciones en @/lib/motion, sin dependencias.
export { Dialog, Drawer } from "./overlay";
export { Floating, Popover, MoreMenu, ContextMenu, MenuItem, MenuLabel, MenuSeparator, type Anchor } from "./menu";
export { SegmentedControl, type SegmentOption } from "./segmented";
export { ViewTabs, useListView, viewFromParams, type ListView } from "./view-tabs";
export { Switch, SearchField, HoldButton, Tooltip, SaveBar, LineField, NUM_INPUT, MoneyInput, parseMoney } from "./controls";
export { FlowBand, FlowCard, FlowMap, FlowStage, FlowTicks, FlowWideCard, type FlowLink } from "./flow-map";
export { SlabStrip, Thumb, Kpi, KpiRow, DataTable, SectionCard, ActionList, Meter, ColumnChart, ListRow, EmptyLine, LinkTile, Totals, DocField, DocSub, DocColumns, DocColumn, type DataColumn, type TotalRow, type ActionItem, type BlockTone } from "./blocks";
export { PageSkeleton, type SkeletonKind } from "./skeletons";
export { Timeline, type TimelineItem } from "./timeline";
export { AnimatedNumber, MetricCard, Avatar, AvatarGroup, Skeleton, SkeletonRows, EmptyState, StatFilter, SegmentBar, SelectionBar, type StatTone } from "./display";
export { Combobox, MultiSelect, type SelectOption } from "./select";
export { ToastProvider, useToast, type ToastApi } from "./toast";
export { ConfirmProvider, useConfirm, type ConfirmOptions } from "./confirm";
export { FacetList, FilterChip, FilterSelect, filterPillClasses, PillInput, type FacetOption } from "./filter";
export { EditableTable, type EditableColumn } from "./editable-table";
export { Notice, NoticeStack, type NoticeTone } from "./notice";
export { SignaturePad } from "./signature-pad";
export { usePager, PagerFooter } from "./pager";
export { BackButton, BackLink } from "./back-link";
