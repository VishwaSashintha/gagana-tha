'use client';

import { useQuery } from '@tanstack/react-query';
import React, { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { SL_DISTRICTS } from '@/lib/constants/districts';
import { cn } from '@/lib/utils';

export interface AddressFieldsValue {
  addressLine: string;
  city: string;
  district: string;
  postalCode?: string;
  instructions?: string;
}

export interface CourierCityOption {
  id: string;
  name: string;
  district?: string;
}

export interface AddressFormProps {
  value: AddressFieldsValue;
  onChange: (next: AddressFieldsValue) => void;
  courierId?: string | null;
  courierSupportsCities?: boolean;
  disabled?: boolean;
  showOptionalFields?: boolean;
  errors?: Partial<Record<keyof AddressFieldsValue, string>>;
  className?: string;
}

export function AddressForm({
  value,
  onChange,
  courierId,
  courierSupportsCities = false,
  disabled = false,
  showOptionalFields = true,
  errors,
  className,
}: AddressFormProps) {
  const datalistId = useId();

  const { data: cities = [] } = useQuery({
    queryKey: queryKeys.couriers.cities(courierId ?? '', ''),
    queryFn: () =>
      api.get<CourierCityOption[]>(`/couriers/${courierId}/cities`),
    enabled: Boolean(courierId && courierSupportsCities),
    staleTime: 24 * 60 * 60 * 1000,
  });

  const handleCityChange = (cityName: string) => {
    const matched = cities.find(
      (c) => c.name.toLowerCase() === cityName.trim().toLowerCase(),
    );
    onChange({
      ...value,
      city: cityName,
      district: matched?.district || value.district,
    });
  };

  return (
    <div className={cn('space-y-3', className)}>
      <div className="space-y-1.5">
        <Label htmlFor="address-line">Delivery address</Label>
        <Textarea
          id="address-line"
          value={value.addressLine}
          disabled={disabled}
          rows={2}
          placeholder="House no., street name, town..."
          onChange={(e) => onChange({ ...value, addressLine: e.target.value })}
        />
        {errors?.addressLine && (
          <p className="text-xs text-danger-600">{errors.addressLine}</p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="address-city">City</Label>
          <Input
            id="address-city"
            list={cities.length > 0 ? datalistId : undefined}
            value={value.city}
            disabled={disabled}
            placeholder="e.g. Nugegoda"
            onChange={(e) => handleCityChange(e.target.value)}
            className="min-h-[42px]"
          />
          {cities.length > 0 && (
            <datalist id={datalistId}>
              {cities.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>
          )}
          {errors?.city && (
            <p className="text-xs text-danger-600">{errors.city}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="address-district">District</Label>
          <Select
            value={value.district || undefined}
            disabled={disabled}
            onValueChange={(district) => onChange({ ...value, district })}
          >
            <SelectTrigger id="address-district" className="min-h-[42px]">
              <SelectValue placeholder="Select district" />
            </SelectTrigger>
            <SelectContent>
              {SL_DISTRICTS.map((dist) => (
                <SelectItem key={dist} value={dist}>
                  {dist}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {errors?.district && (
            <p className="text-xs text-danger-600">{errors.district}</p>
          )}
        </div>
      </div>

      {showOptionalFields && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="address-postal">Postal code (optional)</Label>
            <Input
              id="address-postal"
              value={value.postalCode ?? ''}
              disabled={disabled}
              placeholder="e.g. 10250"
              onChange={(e) =>
                onChange({ ...value, postalCode: e.target.value })
              }
              className="min-h-[42px] font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="address-instructions">Delivery instructions</Label>
            <Input
              id="address-instructions"
              value={value.instructions ?? ''}
              disabled={disabled}
              placeholder="Call before arrival..."
              onChange={(e) =>
                onChange({ ...value, instructions: e.target.value })
              }
              className="min-h-[42px]"
            />
          </div>
        </div>
      )}
    </div>
  );
}
