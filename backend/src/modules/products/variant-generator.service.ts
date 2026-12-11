import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { GenerateVariantsDto } from './dto/variants.dto';
import { ProductsService } from './products.service';

export interface GeneratedCombinationDto {
  key: string;
  label: string;
  sku: string;
  attributeValueIds: string[];
  costPrice?: number;
  sellingPrice?: number;
  minStock?: number;
  skuExists: boolean;
}

export function cartesianProduct<T>(arrays: T[][]): T[][] {
  if (arrays.length === 0) return [];
  return arrays.reduce<T[][]>(
    (acc, curr) => acc.flatMap((prev) => curr.map((item) => [...prev, item])),
    [[]],
  );
}

@Injectable()
export class VariantGeneratorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly productsService: ProductsService,
  ) {}

  async generate(dto: GenerateVariantsDto): Promise<{
    combinations: GeneratedCombinationDto[];
  }> {
    const attrIds = dto.attributes.map((a) => a.attributeId);
    if (new Set(attrIds).size !== attrIds.length) {
      throw AppError.validation('Duplicate attributeId in attributes list', [
        { field: 'attributes', message: 'Each attribute may appear only once' },
      ]);
    }

    const dbAttributes = await this.prisma.attribute.findMany({
      where: { id: { in: attrIds }, isActive: true },
      include: {
        values: { where: { isActive: true } },
      },
    });

    if (dbAttributes.length !== attrIds.length) {
      throw AppError.validation('One or more attributes are invalid or inactive', [
        { field: 'attributes', message: 'Invalid attributeId supplied' },
      ]);
    }

    const attrMap = new Map(dbAttributes.map((a) => [a.id, a]));
    const groups: Array<Array<{ id: string; value: string; attributeId: string }>> = [];

    for (const group of dto.attributes) {
      const attr = attrMap.get(group.attributeId);
      if (!attr) {
        throw AppError.notFound(`Attribute ${group.attributeId} not found`);
      }
      const valueMap = new Map(attr.values.map((v) => [v.id, v]));
      const dedupedValIds = Array.from(new Set(group.attributeValueIds));
      const resolvedGroup: Array<{ id: string; value: string; attributeId: string }> = [];

      for (const valId of dedupedValIds) {
        const val = valueMap.get(valId);
        if (!val) {
          throw AppError.validation(
            `Attribute value ${valId} does not belong to attribute ${attr.name}`,
            [{ field: 'attributes', message: `Invalid attributeValueId ${valId}` }],
          );
        }
        resolvedGroup.push({ id: val.id, value: val.value, attributeId: attr.id });
      }
      groups.push(resolvedGroup);
    }

    const combos = cartesianProduct(groups);
    const skuPattern = await this.settingsService.getValue('sku.pattern');

    const candidateRows = combos.map((combo) => {
      const attributeValueIds = combo.map((c) => c.id);
      const key = [...attributeValueIds].sort().join('|');
      const label = combo.map((c) => c.value).join(' / ');
      const sku = this.productsService.formatVariantSku(
        skuPattern,
        dto.baseSku,
        combo.map((c) => c.value),
      );
      return {
        key,
        label,
        sku,
        attributeValueIds,
      };
    });

    const skus = candidateRows.map((c) => c.sku);
    const existing =
      skus.length > 0
        ? await this.prisma.productVariant.findMany({
            where: { sku: { in: skus } },
            select: { sku: true },
          })
        : [];
    const existingSet = new Set(existing.map((e) => e.sku));

    const combinations: GeneratedCombinationDto[] = candidateRows.map((c) => ({
      key: c.key,
      label: c.label,
      sku: c.sku,
      attributeValueIds: c.attributeValueIds,
      ...(dto.defaults?.costPrice !== undefined
        ? { costPrice: dto.defaults.costPrice }
        : {}),
      ...(dto.defaults?.sellingPrice !== undefined
        ? { sellingPrice: dto.defaults.sellingPrice }
        : {}),
      ...(dto.defaults?.minStock !== undefined
        ? { minStock: dto.defaults.minStock }
        : {}),
      skuExists: existingSet.has(c.sku),
    }));

    return { combinations };
  }
}
