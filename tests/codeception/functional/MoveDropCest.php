<?php

namespace cfiles\functional;

use cfiles\FunctionalTester;
use humhub\modules\cfiles\models\Folder;
use humhub\modules\cfiles\permissions\ManageFiles;
use humhub\modules\space\models\Space;
use PHPUnit\Framework\Assert;
use RuntimeException;
use Yii;

class MoveDropCest
{
    private const TITLE = 'Photos <script src=//example.com/f.js></script>';
    private const ENCODED_TITLE = 'Photos &lt;script src=//example.com/f.js&gt;&lt;/script&gt;';

    public function testTitlesAreEncodedInSuccessMessage(FunctionalTester $I)
    {
        [$folderA, $folderB] = $this->createFolders($I, [self::TITLE, self::TITLE . ' target']);

        $response = $this->drop($I, $folderA, $folderB);

        Assert::assertArrayHasKey('success', $response);
        Assert::assertStringNotContainsString('<script', $response['success']);
        Assert::assertSame(2, substr_count($response['success'], self::ENCODED_TITLE));
    }

    public function testTitleIsEncodedInErrorMessage(FunctionalTester $I)
    {
        [$folder] = $this->createFolders($I, [self::TITLE]);

        // A folder cannot be moved to itself
        $response = $this->drop($I, $folder, $folder);

        Assert::assertArrayHasKey('error', $response);
        Assert::assertStringNotContainsString('<script', $response['error']);
        Assert::assertStringContainsString(self::ENCODED_TITLE, $response['error']);
    }

    private function drop(FunctionalTester $I, Folder $item, Folder $target): array
    {
        $I->amOnSpace2('/cfiles/move/drop', [], [
            'droppedItem' => $item->getItemId(),
            'targetFolder' => $target->getItemId(),
        ]);
        $I->seeResponseCodeIs(200);

        return json_decode($I->grabPageSource(), true, 512, JSON_THROW_ON_ERROR);
    }

    /**
     * @param string[] $titles
     * @return Folder[]
     */
    private function createFolders(FunctionalTester $I, array $titles): array
    {
        $I->enableModule(2, 'cfiles');
        Yii::$app->installationState->setInstalled();
        $I->switchIdentity('User1');

        $space = Space::findOne(2);
        Assert::assertTrue($space->can(ManageFiles::class));
        $root = Folder::getOrInitRoot($space);

        $folders = [];
        foreach ($titles as $title) {
            $folder = $root->newFolder($title);
            if (!$folder->save()) {
                throw new RuntimeException('Folder "' . $title . '" could not be saved');
            }
            $folders[] = $folder;
        }

        return $folders;
    }
}
