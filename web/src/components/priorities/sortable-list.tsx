import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  type UniqueIdentifier,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVerticalIcon } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

interface SortableListProps<T extends { id: number }> {
  /** The items, in their order. */
  items: readonly T[];
  /** The name of an item, which its handle and the announcements give. */
  itemName: (item: T) => string;
  /** Receives the items in their new order once one was dropped elsewhere. */
  onReorder: (items: T[]) => void;
  /** The content of an item, after its handle. */
  renderItem: (item: T) => ReactNode;
  /** The classes of each item. */
  itemClassName?: string;
  className?: string;
  "aria-labelledby": string;
}

/**
 * An ordered list whose items move by drag and drop, each by its handle: with
 * a pointer, or with the keyboard (Space to pick an item up, the arrow keys
 * to move it, Space to drop it, Escape to cancel). A live region announces
 * each step, translated. It is the only component that imports dnd-kit.
 */
export function SortableList<T extends { id: number }>({
  items,
  itemName,
  onReorder,
  renderItem,
  itemClassName,
  className,
  "aria-labelledby": labelledBy,
}: SortableListProps<T>) {
  const { t } = useTranslation();
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  // Whether the item picked up left its place, since it is over itself
  // from the start: announcing that would replace the pick up.
  const moved = useRef(false);
  const ids = items.map(({ id }) => id);
  const count = items.length;

  const indexOf = (id: UniqueIdentifier) => ids.indexOf(Number(id));
  const nameOf = (id: UniqueIdentifier) => {
    const item = items[indexOf(id)];
    return item === undefined ? String(id) : itemName(item);
  };
  /** The values of an announcement about the item of `id` at `at`. */
  const announced = (id: UniqueIdentifier, at: UniqueIdentifier) => ({
    name: nameOf(id),
    position: indexOf(at) + 1,
    count,
  });

  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      moved.current = false;
      return t("sortableList.pickedUp", announced(active.id, active.id));
    },
    onDragOver: ({ active, over }) => {
      if (!moved.current && over?.id === active.id) {
        return undefined;
      }
      moved.current = true;
      return over === null
        ? t("sortableList.outside", { name: nameOf(active.id) })
        : t("sortableList.moved", announced(active.id, over.id));
    },
    onDragEnd: ({ active, over }) =>
      t("sortableList.dropped", announced(active.id, over?.id ?? active.id)),
    onDragCancel: ({ active }) =>
      t("sortableList.cancelled", announced(active.id, active.id)),
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null || over.id === active.id) {
      return;
    }
    onReorder(arrayMove([...items], indexOf(active.id), indexOf(over.id)));
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable: t("sortableList.instructions"),
        },
      }}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol aria-labelledby={labelledBy} className={className}>
          {items.map((item) => (
            <SortableItem
              key={item.id}
              id={item.id}
              name={itemName(item)}
              className={itemClassName}
            >
              {renderItem(item)}
            </SortableItem>
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

interface SortableItemProps {
  id: number;
  /** The name of the item, which names its handle. */
  name: string;
  className?: string | undefined;
  children: ReactNode;
}

/** An item of a sortable list, with the handle that moves it first. */
function SortableItem({ id, name, className, children }: SortableItemProps) {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id,
    attributes: { roleDescription: t("sortableList.roleDescription") },
  });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(className, isDragging && "relative z-10 shadow-md")}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        aria-label={t("sortableList.move", { name })}
        className="flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:cursor-grabbing"
      >
        <GripVerticalIcon aria-hidden />
      </button>
      {children}
    </li>
  );
}
