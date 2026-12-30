import { useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { ListPickerMode } from './types';

export interface ReaderState {
  showThinking: boolean;
  setShowThinking: Dispatch<SetStateAction<boolean>>;
  showTools: boolean;
  setShowTools: Dispatch<SetStateAction<boolean>>;
  showAsciiHint: boolean;
  setShowAsciiHint: Dispatch<SetStateAction<boolean>>;
  showInspector: boolean;
  setShowInspector: Dispatch<SetStateAction<boolean>>;
  expandedBlocks: Record<string, boolean>;
  setExpandedBlocks: Dispatch<SetStateAction<Record<string, boolean>>>;
  editingProject: boolean;
  setEditingProject: Dispatch<SetStateAction<boolean>>;
  projectDraft: string;
  setProjectDraft: Dispatch<SetStateAction<string>>;
  editingTitle: boolean;
  setEditingTitle: Dispatch<SetStateAction<boolean>>;
  titleDraft: string;
  setTitleDraft: Dispatch<SetStateAction<string>>;
  editingPartId: string | null;
  setEditingPartId: Dispatch<SetStateAction<string | null>>;
  partDraft: string;
  setPartDraft: Dispatch<SetStateAction<string>>;
  showFindBar: boolean;
  setShowFindBar: Dispatch<SetStateAction<boolean>>;
  findQuery: string;
  setFindQuery: Dispatch<SetStateAction<string>>;
  openMenuMsgId: string | null;
  setOpenMenuMsgId: Dispatch<SetStateAction<string | null>>;
  listPickerMode: ListPickerMode | null;
  setListPickerMode: Dispatch<SetStateAction<ListPickerMode | null>>;
  newListName: string;
  setNewListName: Dispatch<SetStateAction<string>>;
  copiedMsgId: string | null;
  setCopiedMsgId: Dispatch<SetStateAction<string | null>>;
  addingTag: boolean;
  setAddingTag: Dispatch<SetStateAction<boolean>>;
  newTagDraft: string;
  setNewTagDraft: Dispatch<SetStateAction<string>>;
  editingNote: boolean;
  setEditingNote: Dispatch<SetStateAction<boolean>>;
  noteDraft: string;
  setNoteDraft: Dispatch<SetStateAction<string>>;
}

export function useReaderState(): ReaderState {
  const [showThinking, setShowThinking] = useState(true);
  const [showTools, setShowTools] = useState(true);
  const [showAsciiHint, setShowAsciiHint] = useState(true);
  const [showInspector, setShowInspector] = useState(false);
  const [expandedBlocks, setExpandedBlocks] = useState<Record<string, boolean>>({});
  const [editingProject, setEditingProject] = useState(false);
  const [projectDraft, setProjectDraft] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [editingPartId, setEditingPartId] = useState<string | null>(null);
  const [partDraft, setPartDraft] = useState('');
  const [showFindBar, setShowFindBar] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [openMenuMsgId, setOpenMenuMsgId] = useState<string | null>(null);
  const [listPickerMode, setListPickerMode] = useState<ListPickerMode | null>(null);
  const [newListName, setNewListName] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [addingTag, setAddingTag] = useState(false);
  const [newTagDraft, setNewTagDraft] = useState('');
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');

  return {
    showThinking,
    setShowThinking,
    showTools,
    setShowTools,
    showAsciiHint,
    setShowAsciiHint,
    showInspector,
    setShowInspector,
    expandedBlocks,
    setExpandedBlocks,
    editingProject,
    setEditingProject,
    projectDraft,
    setProjectDraft,
    editingTitle,
    setEditingTitle,
    titleDraft,
    setTitleDraft,
    editingPartId,
    setEditingPartId,
    partDraft,
    setPartDraft,
    showFindBar,
    setShowFindBar,
    findQuery,
    setFindQuery,
    openMenuMsgId,
    setOpenMenuMsgId,
    listPickerMode,
    setListPickerMode,
    newListName,
    setNewListName,
    copiedMsgId,
    setCopiedMsgId,
    addingTag,
    setAddingTag,
    newTagDraft,
    setNewTagDraft,
    editingNote,
    setEditingNote,
    noteDraft,
    setNoteDraft,
  };
}
