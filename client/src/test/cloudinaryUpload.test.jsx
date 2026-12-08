import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockDelete = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('../services/api', () => ({
  api: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    delete: (...args) => mockDelete(...args),
    patch: vi.fn(),
  },
  getApiErrorMessage: (err, fb = 'Error') => err?.message || fb,
}));

vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), {
    success: (...args) => mockToastSuccess(...args),
    error: (...args) => mockToastError(...args),
  }),
}));

const mockAuthState = {
  user: {
    _id: 'd1',
    name: 'Rider One',
    phone: '9876543210',
    role: 'DELIVERY',
    deliveryProfile: { approvalStatus: 'PENDING_APPROVAL', documents: [] },
  },
  refreshMe: vi.fn(),
};

vi.mock('../store/authStore', () => ({
  useAuthStore: () => mockAuthState,
}));

import { ImageUploader } from '../components/common/ImageUploader';
import { DeliveryProfilePage } from '../pages/delivery/DeliveryPages';

function renderWithClient(ui) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Phase 10 - Frontend ImageUploader Progress, Clear, Retry & KYC Folder UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('tracks numeric upload progress, allows retry after failure, and supports explicit clear', async () => {
    mockGet.mockResolvedValue({ data: { data: { cloudinaryConfigured: true } } });

    const onChange = vi.fn();
    let failFirst = true;
    mockPost.mockImplementation((url, body, config) => {
      config?.onUploadProgress?.({ loaded: 50, total: 100 });
      if (failFirst) {
        failFirst = false;
        return Promise.reject(new Error('Network interrupted'));
      }
      config?.onUploadProgress?.({ loaded: 100, total: 100 });
      return Promise.resolve({
        data: {
          data: {
            url: 'https://res.cloudinary.com/demo/image/upload/foodweb/menu/dish1.jpg',
            publicId: 'foodweb/menu/dish1',
          },
        },
      });
    });

    const { container, rerender } = renderWithClient(
      <ImageUploader label="Dish Image" value={{ url: '', publicId: '' }} onChange={onChange} folder="foodweb/menu" />
    );

    const uploadBtn = await screen.findByRole('button', { name: /Upload/i });
    await waitFor(() => expect(uploadBtn).not.toBeDisabled());

    const fileInput = container.querySelector('input[type="file"]');
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'dish.jpg', { type: 'image/jpeg' });

    // First upload fails -> displays error + Retry Upload control
    fireEvent.change(fileInput, { target: { files: [file] } });
    expect(await screen.findByText(/Network interrupted/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry Upload/i })).toBeInTheDocument();

    // Second upload succeeds -> calls onChange with Cloudinary result
    fireEvent.change(fileInput, { target: { files: [file] } });
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({
        url: 'https://res.cloudinary.com/demo/image/upload/foodweb/menu/dish1.jpg',
        publicId: 'foodweb/menu/dish1',
      })
    );

    // Rerender with uploaded value -> Clear button resets url/publicId, invokes DELETE, and supports Retry Delete
    mockDelete
      .mockRejectedValueOnce(new Error('Storage cleanup timeout'))
      .mockResolvedValueOnce({ data: { data: { deleted: true } } });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ImageUploader
            label="Dish Image"
            value={{
              url: 'https://res.cloudinary.com/demo/image/upload/foodweb/menu/dish1.jpg',
              publicId: 'foodweb/menu/dish1',
            }}
            onChange={onChange}
            folder="foodweb/menu"
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /Clear Dish Image/i }));
    expect(onChange).toHaveBeenLastCalledWith({ url: '', publicId: '' });
    await waitFor(() =>
      expect(mockDelete).toHaveBeenCalledWith('/uploads/image', {
        params: { publicId: 'foodweb/menu/dish1' },
        data: { publicId: 'foodweb/menu/dish1' },
      })
    );

    const retryDeleteBtn = await screen.findByRole('button', { name: /Retry Delete/i });
    fireEvent.click(retryDeleteBtn);
    await waitFor(() => expect(mockDelete).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Retry Delete/i })).not.toBeInTheDocument()
    );
  });

  it('strictly disables upload on status error with retry check and routes Delivery KYC uploads to foodweb/kyc', async () => {
    mockGet.mockRejectedValueOnce(new Error('Status check failed'));

    renderWithClient(
      <DeliveryProfilePage />
    );

    expect(await screen.findByRole('button', { name: /Add Document/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Add Document/i }));

    expect(await screen.findByRole('button', { name: /Retry upload check/i })).toBeInTheDocument();

    mockGet.mockResolvedValue({ data: { data: { cloudinaryConfigured: true } } });
    fireEvent.click(screen.getByRole('button', { name: /Retry upload check/i }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Upload/i })).not.toBeDisabled()
    );

    mockPost.mockResolvedValueOnce({
      data: { data: { url: 'https://api.cloudinary.com/signed-kyc', publicId: 'foodweb/kyc/d1/doc1' } },
    });

    const fileInput = document.querySelector('input[type="file"]');
    const kycFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'dl.png', {
      type: 'image/png',
    });
    fireEvent.change(fileInput, { target: { files: [kycFile] } });

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const uploadedFormData = mockPost.mock.calls[0][1];
    expect(uploadedFormData.get('folder')).toBe('foodweb/kyc');
  });
});
