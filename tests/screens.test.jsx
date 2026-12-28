import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ClosetView } from '../src/components/ClosetView.jsx';
import { InsightsView } from '../src/components/InsightsView.jsx';
import { OutfitStudioView } from '../src/components/OutfitStudioView.jsx';

describe('Phase 1 Screen Tests', () => {
  it('renders empty closet state and triggers sample wardrobe or add modal', () => {
    const onAddClick = vi.fn();
    const onLoadSample = vi.fn();
    render(
      <ClosetView
        items={[]}
        onAddClick={onAddClick}
        onEditItem={vi.fn()}
        onToggleArchive={vi.fn()}
        onDeleteItem={vi.fn()}
        onToggleLaundry={vi.fn()}
        onLogWear={vi.fn()}
        onLoadSample={onLoadSample}
        onExportBackup={vi.fn()}
        onImportBackup={vi.fn()}
      />
    );

    expect(screen.getByText(/Your local closet is empty/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Add your first item/i }));
    expect(onAddClick).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByRole('button', { name: /Load sample wardrobe/i })[0]);
    expect(onLoadSample).toHaveBeenCalledTimes(1);
  });

  it('shows rule-based outfit suggestions and handles Like/Save/Wear today actions', () => {
    const onSaveOutfit = vi.fn();
    const onFeedbackOutfit = vi.fn();
    const onWearOutfit = vi.fn();

    const items = [
      {
        id: 'k1',
        name: 'Ivory Kurta',
        category: 'kurta',
        color: 'ivory',
        seasons: ['all-season'],
        occasions: ['casual'],
        comfort: ['modest'],
        inLaundry: false,
        archived: false,
      },
      {
        id: 'b1',
        name: 'Navy Trousers',
        category: 'bottom',
        color: 'navy',
        seasons: ['all-season'],
        occasions: ['casual'],
        comfort: ['modest'],
        inLaundry: false,
        archived: false,
      },
    ];

    render(
      <OutfitStudioView
        items={items}
        outfits={[]}
        colorPairs={[]}
        onUpdateColorPairs={vi.fn()}
        onSaveOutfit={onSaveOutfit}
        onFeedbackOutfit={onFeedbackOutfit}
        onWearOutfit={onWearOutfit}
        onGoToCloset={vi.fn()}
      />
    );

    expect(screen.getByText(/Rule-based \(Kurta\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Like' }));
    expect(onFeedbackOutfit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSaveOutfit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Wear today' }));
    expect(onWearOutfit).toHaveBeenCalledTimes(1);
  });

  it('shows [Removed item] in saved outfits and allows changing neglected period', () => {
    const onChangeNeglectedThreshold = vi.fn();
    render(
      <InsightsView
        items={[]}
        outfits={[
          {
            id: 'o1',
            signature: 'deleted-1|deleted-2',
            itemIds: ['deleted-1'],
            saved: true,
            wearCount: 2,
          },
        ]}
        neglectedDaysThreshold={30}
        onChangeNeglectedThreshold={onChangeNeglectedThreshold}
        onLogWear={vi.fn()}
        onEditItem={vi.fn()}
        onWearOutfit={vi.fn()}
        onRemoveSavedOutfit={vi.fn()}
      />
    );

    expect(screen.getByText('[Removed item]')).toBeInTheDocument();
    const input = screen.getByLabelText(/Period \(days\)/i);
    fireEvent.change(input, { target: { value: '14' } });
    expect(onChangeNeglectedThreshold).toHaveBeenCalledWith(14);
  });

  it('triggers zero-form AI photo upload when files are selected in ClosetView', () => {
    const onAiPhotoUpload = vi.fn();
    render(
      <ClosetView
        items={[]}
        onAiPhotoUpload={onAiPhotoUpload}
        onAddClick={vi.fn()}
        onEditItem={vi.fn()}
        onToggleArchive={vi.fn()}
        onDeleteItem={vi.fn()}
        onToggleLaundry={vi.fn()}
        onLogWear={vi.fn()}
        onLoadSample={vi.fn()}
        onExportBackup={vi.fn()}
        onImportBackup={vi.fn()}
      />
    );

    const fileInput = screen.getByLabelText(/Upload clothing photos for automatic AI tagging/i);
    const file = new File(['abc'], 'shirt.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [file] } });
    expect(onAiPhotoUpload).toHaveBeenCalledWith([file]);
  });

  it('runs AI outfit pairing in OutfitStudioView and renders AI Stylist badge', async () => {
    const items = [
      { id: 't1', name: 'White Tee', category: 'top', color: 'white', seasons: ['all-season'], occasions: ['casual'], comfort: [], inLaundry: false, archived: false },
      { id: 'b1', name: 'Denim Jeans', category: 'bottom', color: 'denim', seasons: ['all-season'], occasions: ['casual'], comfort: [], inLaundry: false, archived: false },
    ];
    const onAiPairOutfits = vi.fn().mockResolvedValue([
      {
        id: 'ai-outfit-1',
        title: 'Classic Tee & Denim',
        outfitType: 'Separates',
        items,
        signature: 'b1|t1',
        explanation: 'Clean everyday contrast.',
        source: 'ai',
      },
    ]);

    render(
      <OutfitStudioView
        items={items}
        outfits={[]}
        colorPairs={[]}
        onUpdateColorPairs={vi.fn()}
        onSaveOutfit={vi.fn()}
        onFeedbackOutfit={vi.fn()}
        onWearOutfit={vi.fn()}
        onGoToCloset={vi.fn()}
        onAiPairOutfits={onAiPairOutfits}
        onGenerateOutfitImage={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /AI Pair My Closet/i }));
    expect(onAiPairOutfits).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('AI Stylist')).toBeInTheDocument();
    expect(screen.getByText(/Classic Tee & Denim/i)).toBeInTheDocument();
  });
});
